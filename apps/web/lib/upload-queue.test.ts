import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UploadQueueController, type UploadFileLike } from "./upload-queue";

function makeFakeFiles(count: number): UploadFileLike[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `WED_${String(i + 1).padStart(4, "0")}.jpg`,
    size: 2048 + i,
    type: "image/jpeg",
    lastModified: 1700000000000 + i,
  }));
}

describe("UploadQueueController", () => {
  it("uploads 100 photos with bounded concurrency, survives a mid-batch network drop, resumes cleanly, and finishes with zero duplicates", async () => {
    const completedNames = new Set<string>();
    let networkOnline = true;
    let activeUploads = 0;
    let maxObservedConcurrency = 0;
    let uploadCalls = 0;
    let seq = 0;

    const queue = new UploadQueueController({
      concurrency: 4,
      maxRetries: 0,
      retryDelayMs: 0,
      transport: {
        async requestUpload(input) {
          seq += 1;
          const id = `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
          return {
            photo: {
              id,
              galleryId: "00000000-0000-4000-8000-000000000000",
              filename: input.filename,
              originalKey: `raw/${id}.jpg`,
              status: "pending",
              failureReason: null,
              width: null,
              height: null,
              size: input.size,
              mime: input.mime,
              checksum: null,
              takenAt: null,
              variants: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
            uploadUrl: `https://storage.example.test/${id}`,
            uploadMethod: "PUT",
            uploadHeaders: { "content-type": input.mime },
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
          };
        },
        async uploadBinary(input) {
          activeUploads += 1;
          maxObservedConcurrency = Math.max(maxObservedConcurrency, activeUploads);
          uploadCalls += 1;
          try {
            await new Promise((r) => setTimeout(r, 1));
            // Drop the network after 35 uploads to simulate Wi-Fi loss midway
            if (uploadCalls > 35 && uploadCalls <= 60) {
              networkOnline = false;
            }
            if (!networkOnline) {
              throw new Error("Network offline");
            }
            input.onProgress(100);
          } finally {
            activeUploads -= 1;
          }
        },
        async completeUpload(photoId) {
          return {
            photo: {
              id: photoId,
              galleryId: "00000000-0000-4000-8000-000000000000",
              filename: photoId,
              originalKey: `raw/${photoId}.jpg`,
              status: "ready",
              failureReason: null,
              width: 1200,
              height: 800,
              size: 2048,
              mime: "image/jpeg",
              checksum: "abc",
              takenAt: null,
              variants: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          };
        },
      },
      onPhotoReady(photo) {
        completedNames.add(photo.id);
      },
    });

    const files = makeFakeFiles(100);
    const firstAdd = queue.addFiles(files);
    assert.equal(firstAdd.added, 100);
    assert.equal(firstAdd.skippedDuplicates, 0);

    await queue.whenIdle();
    const midSnap = queue.snapshot();
    const failedMidway = midSnap.filter((i) => i.status === "failed");
    assert.ok(failedMidway.length > 0, "expected mid-batch network failures");

    // Re-dropping the exact same 100 files skips already-ready photos (no duplicates)
    networkOnline = true;
    const reAdd = queue.addFiles(files);
    assert.equal(reAdd.skippedDuplicates, 100 - failedMidway.length);

    queue.resume();
    await queue.whenIdle();

    const finalSnap = queue.snapshot();
    assert.equal(finalSnap.length, 100);
    assert.equal(
      finalSnap.filter((i) => i.status === "ready").length,
      100,
      "all 100 photos should finish ready after resume",
    );
    assert.equal(completedNames.size, 100, "no duplicate completions");
    assert.ok(maxObservedConcurrency <= 4, "must respect concurrency cap");
    assert.ok(maxObservedConcurrency >= 2, "must upload in parallel");
  });

  it("rejects files over 50 MB or unsupported MIME types before calling API", () => {
    let apiCalled = false;
    const queue = new UploadQueueController({
      transport: {
        async requestUpload() {
          apiCalled = true;
          throw new Error("should not call");
        },
        async uploadBinary() {},
        async completeUpload() {
          throw new Error("should not call");
        },
      },
    });

    queue.addFiles([
      { name: "huge.jpg", size: 60 * 1024 * 1024, type: "image/jpeg" },
      { name: "malware.svg", size: 1024, type: "image/svg+xml" },
    ]);

    const snap = queue.snapshot();
    assert.equal(apiCalled, false);
    assert.equal(snap.every((i) => i.status === "failed"), true);
  });
});
