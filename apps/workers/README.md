# @vowverse/workers

Image processing pipeline for P4 Photographer Galleries:
- **Magic-byte validation** (`detectImageMagicBytes`): verifies JPEG, PNG, WebP, and HEIC/HEIF headers before decoding.
- **`sharp` derivative pipeline** (`processPhotoBuffer` / `executePhotoJob`):
  - Auto-rotates based on EXIF orientation and extracts `DateTimeOriginal`.
  - Strips all EXIF and GPS metadata from every output variant.
  - Emits `thumb` (~400px WebP), `web` (~2000px WebP), and optional `watermarked` WebP variants.
  - Idempotent on retries; corrupt payloads transition cleanly to `failed` with a stored reason without crashing the worker.
- **Cloud Run / Eventarc receiver** (`createWorkerServer`): bounded concurrency HTTP push handler authenticated with `WORKER_SHARED_SECRET`.
