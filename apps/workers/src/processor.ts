import sharp from "sharp";
import type { PhotoVariantKind } from "@vowverse/contracts";
import { computeSha256Hex, detectImageMagicBytes } from "./magic-bytes";

export const THUMB_MAX_DIMENSION = 400;
export const WEB_MAX_DIMENSION = 2000;
/** Cap decoded pixels (100 MP) to block decompression bomb payloads. */
export const MAX_INPUT_PIXELS = 100_000_000;

export interface GeneratedVariant {
  kind: PhotoVariantKind;
  buffer: Buffer;
  width: number;
  height: number;
  size: number;
  mime: "image/webp";
}

export interface ProcessedPhotoResult {
  width: number;
  height: number;
  checksum: string;
  takenAt: Date | null;
  variants: GeneratedVariant[];
}

export interface ProcessPhotoOptions {
  watermarkText?: string | null;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Best-effort EXIF DateTimeOriginal extractor from raw EXIF bytes
 * (formatted as "YYYY:MM:DD HH:MM:SS"). Never throws on malformed EXIF.
 */
export function extractExifDate(exifBuffer?: Buffer): Date | null {
  if (!exifBuffer || exifBuffer.length < 19) return null;
  const ascii = exifBuffer.toString("latin1");
  const match = ascii.match(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}Z`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getUTCFullYear();
  if (y < 1970 || y > 2100) return null;
  return parsed;
}

function createWatermarkSvg(
  width: number,
  height: number,
  text: string,
): Buffer {
  const safeText = escapeXml(text.trim().slice(0, 80));
  const fontSize = Math.max(18, Math.round(Math.min(width, height) * 0.045));
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`,
    `<g transform="translate(${Math.round(width / 2)} ${Math.round(height / 2)}) rotate(-24)">`,
    `<text x="0" y="0" text-anchor="middle" dominant-baseline="middle"`,
    ` font-family="Georgia, serif" font-size="${fontSize}" font-weight="600"`,
    ` fill="rgba(255,255,255,0.42)" stroke="rgba(0,0,0,0.22)" stroke-width="1"`,
    ` letter-spacing="2">${safeText}</text>`,
    `</g>`,
    `</svg>`,
  ].join("");
  return Buffer.from(svg, "utf8");
}

/**
 * Decode an uploaded image buffer with `sharp`, auto-rotate via EXIF
 * orientation, strip ALL EXIF/GPS metadata on outputs, and produce
 * WebP `thumb` (~400px), `web` (~2000px), and optional `watermarked` variants.
 */
export async function processPhotoBuffer(
  rawBytes: Buffer,
  options: ProcessPhotoOptions = {},
): Promise<ProcessedPhotoResult> {
  const detectedMime = detectImageMagicBytes(rawBytes);
  if (!detectedMime) {
    throw new Error("Unsupported or spoofed image signature");
  }

  const checksum = computeSha256Hex(rawBytes);

  // Read EXIF before auto-rotation & metadata stripping.
  const sourceMeta = await sharp(rawBytes, {
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: "error",
  }).metadata();

  if (!sourceMeta.width || !sourceMeta.height) {
    throw new Error("Image dimensions could not be determined");
  }

  const takenAt = extractExifDate(sourceMeta.exif);

  // Normalize orientation once; sharp strips EXIF/GPS by default unless keepExif() is called.
  const rotated = sharp(rawBytes, {
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: "error",
  }).rotate();

  // Compute post-rotation dimensions (orientations 5-8 swap width & height).
  const swapsAxes =
    sourceMeta.orientation !== undefined && sourceMeta.orientation >= 5;
  const finalWidth = swapsAxes ? sourceMeta.height : sourceMeta.width;
  const finalHeight = swapsAxes ? sourceMeta.width : sourceMeta.height;

  const variants: GeneratedVariant[] = [];

  // 1. Thumbnail (~400px longest side, WebP, EXIF/GPS stripped)
  const thumbOut = await rotated
    .clone()
    .resize({
      width: THUMB_MAX_DIMENSION,
      height: THUMB_MAX_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 78 })
    .toBuffer({ resolveWithObject: true });

  variants.push({
    kind: "thumb",
    buffer: thumbOut.data,
    width: thumbOut.info.width,
    height: thumbOut.info.height,
    size: thumbOut.data.length,
    mime: "image/webp",
  });

  // 2. Web display version (~2000px longest side, WebP, EXIF/GPS stripped)
  const webOut = await rotated
    .clone()
    .resize({
      width: WEB_MAX_DIMENSION,
      height: WEB_MAX_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 84 })
    .toBuffer({ resolveWithObject: true });

  variants.push({
    kind: "web",
    buffer: webOut.data,
    width: webOut.info.width,
    height: webOut.info.height,
    size: webOut.data.length,
    mime: "image/webp",
  });

  // 3. Optional watermarked copy (same dimensions as web variant, EXIF/GPS stripped)
  const wmText = options.watermarkText?.trim();
  if (wmText) {
    const wmSvg = createWatermarkSvg(
      webOut.info.width,
      webOut.info.height,
      wmText,
    );
    const wmOut = await sharp(webOut.data, {
      limitInputPixels: MAX_INPUT_PIXELS,
    })
      .composite([{ input: wmSvg, gravity: "center" }])
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });

    variants.push({
      kind: "watermarked",
      buffer: wmOut.data,
      width: wmOut.info.width,
      height: wmOut.info.height,
      size: wmOut.data.length,
      mime: "image/webp",
    });
  }

  return {
    width: finalWidth,
    height: finalHeight,
    checksum,
    takenAt,
    variants,
  };
}

export interface PhotoJobContext {
  photoId: string;
  tenantId: string;
  galleryId: string;
  originalKey: string;
  watermarkText?: string | null;
  currentStatus: string;
  readRawObject: (key: string) => Promise<Buffer>;
  writeVariantObject: (
    kind: PhotoVariantKind,
    buffer: Buffer,
  ) => Promise<string>;
  markProcessing: () => Promise<boolean>;
  markReady: (payload: {
    width: number;
    height: number;
    checksum: string;
    takenAt: Date | null;
    variants: Array<{
      kind: PhotoVariantKind;
      key: string;
      width: number;
      height: number;
      size: number;
      mime: string;
    }>;
  }) => Promise<void>;
  markFailed: (reason: string) => Promise<void>;
}

/**
 * Idempotent photo processing workflow. Retries on an already-ready photo
 * no-op safely, and corrupt files transition to `failed` without crashing.
 */
export async function executePhotoJob(
  ctx: PhotoJobContext,
): Promise<{ status: "ready" | "failed" | "skipped"; reason?: string }> {
  if (ctx.currentStatus === "ready") {
    return { status: "skipped" };
  }

  const claimed = await ctx.markProcessing();
  if (!claimed) {
    return { status: "skipped" };
  }

  try {
    const rawBuffer = await ctx.readRawObject(ctx.originalKey);
    const result = await processPhotoBuffer(rawBuffer, {
      watermarkText: ctx.watermarkText,
    });

    const storedVariants: Array<{
      kind: PhotoVariantKind;
      key: string;
      width: number;
      height: number;
      size: number;
      mime: string;
    }> = [];

    for (const v of result.variants) {
      const key = await ctx.writeVariantObject(v.kind, v.buffer);
      storedVariants.push({
        kind: v.kind,
        key,
        width: v.width,
        height: v.height,
        size: v.size,
        mime: v.mime,
      });
    }

    await ctx.markReady({
      width: result.width,
      height: result.height,
      checksum: result.checksum,
      takenAt: result.takenAt,
      variants: storedVariants,
    });

    return { status: "ready" };
  } catch (err) {
    const rawMessage =
      err instanceof Error ? err.message : "Image processing failed";
    const safeReason = rawMessage.replace(/[\r\n]+/g, " ").slice(0, 200);
    await ctx.markFailed(safeReason);
    return { status: "failed", reason: safeReason };
  }
}

/**
 * Bounded concurrency queue for worker memory safety when bursts arrive.
 */
export class BoundedConcurrencyQueue {
  private active = 0;
  private readonly pending: Array<() => void> = [];

  constructor(private readonly maxConcurrency: number = 3) {
    if (maxConcurrency < 1) {
      throw new Error("maxConcurrency must be >= 1");
    }
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrency) {
      await new Promise<void>((resolve) => this.pending.push(resolve));
    }
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      const next = this.pending.shift();
      if (next) next();
    }
  }

  get inFlight(): number {
    return this.active;
  }

  get queued(): number {
    return this.pending.length;
  }
}
