import {
  ALLOWED_PHOTO_MIMES,
  MAX_PHOTO_SIZE_BYTES,
  type AllowedPhotoMime,
  type PhotoRecord,
  type RequestUploadResponse,
} from "@vowverse/contracts";

export type UploadItemStatus =
  | "queued"
  | "uploading"
  | "completing"
  | "ready"
  | "failed";

export interface UploadFileLike {
  name: string;
  size: number;
  type: string;
  lastModified?: number;
}

export interface UploadQueueItem {
  key: string;
  file: UploadFileLike;
  mime: AllowedPhotoMime | null;
  status: UploadItemStatus;
  progress: number;
  attempts: number;
  photoId?: string;
  photo?: PhotoRecord;
  error?: string;
}

export interface UploadTransport {
  requestUpload: (input: {
    filename: string;
    size: number;
    mime: AllowedPhotoMime;
  }) => Promise<RequestUploadResponse>;
  uploadBinary: (input: {
    url: string;
    method: "PUT";
    headers: Record<string, string>;
    file: UploadFileLike;
    onProgress: (percent: number) => void;
    signal?: AbortSignal;
  }) => Promise<void>;
  completeUpload: (photoId: string) => Promise<{ photo: PhotoRecord }>;
}

const MIME_SET = new Set<string>(ALLOWED_PHOTO_MIMES);

export function inferPhotoMime(file: UploadFileLike): AllowedPhotoMime | null {
  const normalized = file.type.trim().toLowerCase();
  if (MIME_SET.has(normalized)) return normalized as AllowedPhotoMime;
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".heic")) return "image/heic";
  if (lower.endsWith(".heif")) return "image/heif";
  return null;
}

export function fileDedupeKey(file: UploadFileLike): string {
  return `${file.name}::${file.size}::${file.lastModified ?? 0}`;
}

export interface UploadQueueOptions {
  concurrency?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  transport: UploadTransport;
  onChange?: (items: UploadQueueItem[]) => void;
  onPhotoReady?: (photo: PhotoRecord) => void;
}

/**
 * Resilient parallel upload queue supporting 3-5 concurrent uploads,
 * deduplication across retries/resumes, pause/resume, per-file progress,
 * and automatic `/complete` finalization.
 */
export class UploadQueueController {
  private readonly items = new Map<string, UploadQueueItem>();
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private concurrency: number;
  private paused = false;
  private activeCount = 0;
  private readonly activeControllers = new Map<string, AbortController>();
  private drainWaiters: Array<() => void> = [];

  constructor(private readonly options: UploadQueueOptions) {
    this.concurrency = Math.min(5, Math.max(1, options.concurrency ?? 4));
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 400);
  }

  get isPaused(): boolean {
    return this.paused;
  }

  setConcurrency(n: number): void {
    this.concurrency = Math.min(5, Math.max(1, n));
    this.pump();
  }

  snapshot(): UploadQueueItem[] {
    return [...this.items.values()].map((item) => ({ ...item }));
  }

  private emit(): void {
    this.options.onChange?.(this.snapshot());
    if (this.activeCount === 0 && !this.hasRunnableItems()) {
      const waiters = this.drainWaiters;
      this.drainWaiters = [];
      for (const resolve of waiters) resolve();
    }
  }

  private hasRunnableItems(): boolean {
    if (this.paused) return false;
    for (const item of this.items.values()) {
      if (item.status === "queued") return true;
    }
    return false;
  }

  addFiles(files: UploadFileLike[]): { added: number; skippedDuplicates: number } {
    let added = 0;
    let skippedDuplicates = 0;

    for (const file of files) {
      const key = fileDedupeKey(file);
      const existing = this.items.get(key);
      if (existing) {
        // Never duplicate an already queued, in-flight, or completed photo
        if (existing.status === "failed") {
          existing.status = "queued";
          existing.error = undefined;
          existing.progress = 0;
          added += 1;
        } else {
          skippedDuplicates += 1;
        }
        continue;
      }

      const mime = inferPhotoMime(file);
      if (!mime) {
        this.items.set(key, {
          key,
          file,
          mime: null,
          status: "failed",
          progress: 0,
          attempts: 0,
          error: "Unsupported file type. Use JPEG, PNG, WebP, or HEIC.",
        });
        added += 1;
        continue;
      }

      if (file.size <= 0 || file.size > MAX_PHOTO_SIZE_BYTES) {
        this.items.set(key, {
          key,
          file,
          mime,
          status: "failed",
          progress: 0,
          attempts: 0,
          error: "File must be between 1 byte and 50 MB.",
        });
        added += 1;
        continue;
      }

      this.items.set(key, {
        key,
        file,
        mime,
        status: "queued",
        progress: 0,
        attempts: 0,
      });
      added += 1;
    }

    this.emit();
    this.pump();
    return { added, skippedDuplicates };
  }

  pause(): void {
    this.paused = true;
    for (const [key, ctrl] of this.activeControllers) {
      ctrl.abort();
      this.activeControllers.delete(key);
    }
    this.emit();
  }

  resume(): void {
    this.paused = false;
    for (const item of this.items.values()) {
      if (item.status === "failed" && item.mime && item.file.size <= MAX_PHOTO_SIZE_BYTES) {
        item.status = "queued";
        item.error = undefined;
      }
    }
    this.emit();
    this.pump();
  }

  retryFailed(): void {
    for (const item of this.items.values()) {
      if (item.status === "failed" && item.mime && item.file.size <= MAX_PHOTO_SIZE_BYTES) {
        item.status = "queued";
        item.error = undefined;
        item.progress = 0;
        item.attempts = 0;
      }
    }
    this.paused = false;
    this.emit();
    this.pump();
  }

  clearFinished(): void {
    for (const [key, item] of this.items) {
      if (item.status === "ready") {
        this.items.delete(key);
      }
    }
    this.emit();
  }

  whenIdle(): Promise<void> {
    if (this.activeCount === 0 && !this.hasRunnableItems()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.drainWaiters.push(resolve);
    });
  }

  private pump(): void {
    if (this.paused) return;
    while (this.activeCount < this.concurrency) {
      const next = [...this.items.values()].find((i) => i.status === "queued");
      if (!next) break;
      void this.processItem(next);
    }
  }

  private async processItem(item: UploadQueueItem): Promise<void> {
    if (!item.mime) return;
    this.activeCount += 1;
    item.status = "uploading";
    item.progress = Math.max(item.progress, 2);
    this.emit();

    const controller = new AbortController();
    this.activeControllers.set(item.key, controller);

    try {
      let lastError: unknown;
      for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
        if (this.paused || controller.signal.aborted) {
          item.status = "queued";
          item.progress = 0;
          return;
        }
        item.attempts += 1;
        try {
          // Reuse existing photoId if already allocated? Request fresh presigned URL if none or expired
          const req = await this.options.transport.requestUpload({
            filename: item.file.name,
            size: item.file.size,
            mime: item.mime,
          });
          item.photoId = req.photo.id;

          await this.options.transport.uploadBinary({
            url: req.uploadUrl,
            method: req.uploadMethod,
            headers: req.uploadHeaders,
            file: item.file,
            signal: controller.signal,
            onProgress: (pct) => {
              item.progress = Math.min(95, Math.max(5, Math.round(pct * 0.92)));
              this.emit();
            },
          });

          item.status = "completing";
          item.progress = 96;
          this.emit();

          const completed = await this.options.transport.completeUpload(
            req.photo.id,
          );
          if (completed.photo.status === "failed") {
            item.status = "failed";
            item.photo = completed.photo;
            item.error =
              completed.photo.failureReason ?? "Image processing failed.";
            return;
          }

          item.status = "ready";
          item.progress = 100;
          item.photo = completed.photo;
          item.error = undefined;
          this.options.onPhotoReady?.(completed.photo);
          return;
        } catch (err) {
          lastError = err;
          if (this.paused || controller.signal.aborted) {
            item.status = "queued";
            item.progress = 0;
            return;
          }
          // Do not retry non-transient client/validation rejections
          const status = (err as { status?: number })?.status;
          if (status === 400 || status === 403 || status === 409 || status === 413 || status === 422) {
            break;
          }
          if (attempt < this.maxRetries && this.retryDelayMs > 0) {
            await new Promise((r) =>
              setTimeout(r, this.retryDelayMs * (attempt + 1)),
            );
          }
        }
      }

      item.status = "failed";
      item.error =
        lastError instanceof Error ? lastError.message : "Upload failed";
    } finally {
      this.activeControllers.delete(item.key);
      this.activeCount -= 1;
      this.emit();
      this.pump();
    }
  }
}

/**
 * Browser XHR binary uploader that uploads straight to the presigned GCS/local URL
 * with live upload progress events and AbortSignal support.
 */
export function uploadFileWithXhr(input: {
  url: string;
  method: "PUT";
  headers: Record<string, string>;
  file: UploadFileLike;
  onProgress: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(input.method, input.url, true);
    for (const [k, v] of Object.entries(input.headers)) {
      xhr.setRequestHeader(k, v);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        input.onProgress((ev.loaded / ev.total) * 100);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        input.onProgress(100);
        resolve();
      } else {
        const err = new Error(`Upload rejected (HTTP ${xhr.status})`) as Error & {
          status?: number;
        };
        err.status = xhr.status;
        reject(err);
      }
    };

    xhr.onerror = () => reject(new Error("Network connection dropped during upload"));
    xhr.onabort = () => reject(new Error("Upload paused"));

    if (input.signal) {
      if (input.signal.aborted) {
        xhr.abort();
        return;
      }
      input.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }

    xhr.send(input.file as unknown as Blob);
  });
}
