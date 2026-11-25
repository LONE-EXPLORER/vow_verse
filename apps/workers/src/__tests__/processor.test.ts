import assert from "node:assert/strict";
import { describe, it } from "node:test";
import sharp from "sharp";
import {
  BoundedConcurrencyQueue,
  detectImageMagicBytes,
  executePhotoJob,
  processPhotoBuffer,
} from "../index";

describe("magic-byte image validation", () => {
  it("identifies JPEG, PNG, WebP, and HEIC signatures accurately", async () => {
    const jpeg = await sharp({
      create: { width: 16, height: 16, channels: 3, background: "#8b1e3f" },
    })
      .jpeg()
      .toBuffer();
    const png = await sharp({
      create: { width: 16, height: 16, channels: 4, background: "#d4af37" },
    })
      .png()
      .toBuffer();
    const webp = await sharp({
      create: { width: 16, height: 16, channels: 3, background: "#1b4332" },
    })
      .webp()
      .toBuffer();

    // Minimal valid ISO BMFF ftyp header for HEIC
    const heic = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
      0x00, 0x00, 0x00, 0x00, 0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63,
    ]);

    assert.equal(detectImageMagicBytes(jpeg), "image/jpeg");
    assert.equal(detectImageMagicBytes(png), "image/png");
    assert.equal(detectImageMagicBytes(webp), "image/webp");
    assert.equal(detectImageMagicBytes(heic), "image/heic");
  });

  it("rejects spoofed HTML, SVG, scripts, and truncated files", () => {
    assert.equal(
      detectImageMagicBytes(Buffer.from("<svg><script>alert(1)</script></svg>")),
      null,
    );
    assert.equal(
      detectImageMagicBytes(Buffer.from("<html><body>not a jpg</body></html>")),
      null,
    );
    assert.equal(detectImageMagicBytes(Buffer.from([0xff, 0xd8])), null);
  });
});

describe("sharp photo processing pipeline", () => {
  it("strips EXIF/GPS metadata, auto-rotates, and produces thumb, web, and watermarked WebP variants", async () => {
    // Generate a 2400x1600 JPEG with EXIF orientation 6 (90 deg CW) & GPS/camera tags
    const input = await sharp({
      create: {
        width: 2400,
        height: 1600,
        channels: 3,
        background: { r: 196, g: 124, b: 64 },
      },
    })
      .withMetadata({ orientation: 6 })
      .withExifMerge({
        IFD0: {
          Make: "TestCam",
        },
        IFD2: {
          DateTimeOriginal: "2026:11:20 18:30:00",
        },
        IFD3: {
          GPSLatitudeRef: "N",
        },
      })
      .jpeg({ quality: 85 })
      .toBuffer();

    const result = await processPhotoBuffer(input, {
      watermarkText: "© Vowverse Studio",
    });

    // Orientation 6 swaps 2400x1600 -> 1600x2400
    assert.equal(result.width, 1600);
    assert.equal(result.height, 2400);
    assert.equal(result.checksum.length, 64);
    assert.ok(result.takenAt instanceof Date);
    assert.equal(result.takenAt?.getUTCFullYear(), 2026);
    assert.equal(result.variants.length, 3);

    const thumb = result.variants.find((v) => v.kind === "thumb")!;
    const web = result.variants.find((v) => v.kind === "web")!;
    const wm = result.variants.find((v) => v.kind === "watermarked")!;

    assert.equal(thumb.mime, "image/webp");
    assert.ok(Math.max(thumb.width, thumb.height) <= 400);
    assert.equal(web.mime, "image/webp");
    assert.ok(Math.max(web.width, web.height) <= 2000);
    assert.equal(wm.mime, "image/webp");
    assert.equal(wm.width, web.width);
    assert.equal(wm.height, web.height);

    // Verify ALL EXIF / GPS metadata was stripped from every output variant
    for (const variant of result.variants) {
      const meta = await sharp(variant.buffer).metadata();
      assert.equal(meta.format, "webp");
      assert.equal(meta.exif, undefined);
      assert.equal(meta.orientation, undefined);
    }
  });

  it("handles corrupt files gracefully (marks failed without crashing) and is idempotent on ready retries", async () => {
    // 1. Corrupt JPEG (valid magic header, garbage body)
    const corruptJpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      0xde, 0xad, 0xbe, 0xef,
    ]);

    let failedReason = "";
    const failedOutcome = await executePhotoJob({
      photoId: "00000000-0000-4000-8000-000000000001",
      tenantId: "00000000-0000-4000-8000-000000000002",
      galleryId: "00000000-0000-4000-8000-000000000003",
      originalKey: "raw/corrupt.jpg",
      currentStatus: "uploaded",
      readRawObject: async () => corruptJpeg,
      writeVariantObject: async () => "never-called",
      markProcessing: async () => true,
      markReady: async () => {
        throw new Error("should not reach ready");
      },
      markFailed: async (reason) => {
        failedReason = reason;
      },
    });

    assert.equal(failedOutcome.status, "failed");
    assert.ok(failedReason.length > 0);

    // 2. Idempotency: retrying an already-ready photo does not duplicate work
    let readCalled = false;
    const skippedOutcome = await executePhotoJob({
      photoId: "00000000-0000-4000-8000-000000000001",
      tenantId: "00000000-0000-4000-8000-000000000002",
      galleryId: "00000000-0000-4000-8000-000000000003",
      originalKey: "raw/done.jpg",
      currentStatus: "ready",
      readRawObject: async () => {
        readCalled = true;
        return Buffer.alloc(0);
      },
      writeVariantObject: async () => "never-called",
      markProcessing: async () => true,
      markReady: async () => {},
      markFailed: async () => {},
    });

    assert.equal(skippedOutcome.status, "skipped");
    assert.equal(readCalled, false);
  });

  it("caps parallel executions with BoundedConcurrencyQueue", async () => {
    const queue = new BoundedConcurrencyQueue(2);
    let maxObserved = 0;
    let running = 0;

    await Promise.all(
      Array.from({ length: 6 }, () =>
        queue.run(async () => {
          running += 1;
          maxObserved = Math.max(maxObserved, running);
          await new Promise((r) => setTimeout(r, 15));
          running -= 1;
        }),
      ),
    );

    assert.equal(maxObserved, 2);
  });
});
