"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PhotoRecord } from "@vowverse/contracts";
import { api } from "@/lib/api";
import {
  UploadQueueController,
  uploadFileWithXhr,
  type UploadQueueItem,
} from "@/lib/upload-queue";

interface GalleryUploaderProps {
  galleryId: string;
  disabled?: boolean;
  onPhotoReady: (photo: PhotoRecord) => void;
}

export function GalleryUploader({
  galleryId,
  disabled = false,
  onPhotoReady,
}: GalleryUploaderProps) {
  const [items, setItems] = useState<UploadQueueItem[]>([]);
  const [paused, setPaused] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [concurrency, setConcurrency] = useState(4);
  const [dedupeNote, setDedupeNote] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onPhotoReadyRef = useRef(onPhotoReady);
  onPhotoReadyRef.current = onPhotoReady;

  const controller = useMemo(() => {
    return new UploadQueueController({
      concurrency: 4,
      maxRetries: 2,
      retryDelayMs: 600,
      transport: {
        requestUpload: (input) => api.requestPhotoUpload(galleryId, input),
        uploadBinary: uploadFileWithXhr,
        completeUpload: (photoId) => api.completePhotoUpload(photoId),
      },
      onChange: (snap) => setItems(snap),
      onPhotoReady: (photo) => onPhotoReadyRef.current(photo),
    });
  }, [galleryId]);

  useEffect(() => {
    controller.setConcurrency(concurrency);
  }, [controller, concurrency]);

  useEffect(() => {
    return () => {
      controller.pause();
    };
  }, [controller]);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || disabled) return;
    const result = controller.addFiles(Array.from(fileList));
    if (result.skippedDuplicates > 0) {
      setDedupeNote(
        `Skipped ${result.skippedDuplicates} duplicate file(s) already in queue or uploaded.`,
      );
    } else {
      setDedupeNote("");
    }
  };

  const stats = useMemo(() => {
    const total = items.length;
    const ready = items.filter((i) => i.status === "ready").length;
    const failed = items.filter((i) => i.status === "failed").length;
    const active = items.filter(
      (i) =>
        i.status === "queued" ||
        i.status === "uploading" ||
        i.status === "completing",
    ).length;
    const avgProgress =
      total === 0
        ? 0
        : Math.round(items.reduce((sum, i) => sum + i.progress, 0) / total);
    return { total, ready, failed, active, avgProgress };
  }, [items]);

  return (
    <div className="uploader-box">
      <div
        className={dragging ? "dropzone dragging" : "dropzone"}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
          disabled={disabled}
          className="sr-only"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <p className="dropzone-title">
          Drag &amp; drop wedding photos here, or{" "}
          <button
            type="button"
            className="link-btn"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
          >
            browse files
          </button>
        </p>
        <p className="muted">
          JPEG, PNG, WebP, or HEIC up to 50 MB each · Direct presigned upload ·
          EXIF &amp; GPS stripped automatically on WebP derivatives.
        </p>
      </div>

      <div className="uploader-toolbar">
        <label className="concurrency-select">
          <span>Parallel uploads</span>
          <select
            value={concurrency}
            onChange={(e) => setConcurrency(Number(e.target.value))}
          >
            <option value={3}>3 at once</option>
            <option value={4}>4 at once</option>
            <option value={5}>5 at once</option>
          </select>
        </label>

        {stats.total > 0 && (
          <div className="btn-row">
            {stats.active > 0 && !paused && (
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => {
                  controller.pause();
                  setPaused(true);
                }}
              >
                Pause
              </button>
            )}
            {(paused || stats.failed > 0) && (
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => {
                  setPaused(false);
                  controller.resume();
                }}
              >
                {paused ? "Resume queue" : `Retry ${stats.failed} failed`}
              </button>
            )}
            {stats.ready > 0 && (
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => controller.clearFinished()}
              >
                Clear finished
              </button>
            )}
          </div>
        )}
      </div>

      {dedupeNote && <p className="muted">{dedupeNote}</p>}

      {stats.total > 0 && (
        <div className="upload-summary">
          <div className="upload-summary-row">
            <span>
              {stats.ready} / {stats.total} ready
              {stats.failed > 0 ? ` · ${stats.failed} failed` : ""}
              {paused ? " · Paused" : ""}
            </span>
            <span>{stats.avgProgress}%</span>
          </div>
          <div className="progress-track" aria-hidden="true">
            <div
              className="progress-fill"
              style={{ width: `${stats.avgProgress}%` }}
            />
          </div>
        </div>
      )}

      {items.length > 0 && (
        <ul className="upload-list" aria-label="Upload queue">
          {items.slice(0, 60).map((item) => (
            <li key={item.key} className="upload-item">
              <div className="upload-item-meta">
                <strong className="upload-filename">{item.file.name}</strong>
                <span className="muted">
                  {(item.file.size / (1024 * 1024)).toFixed(2)} MB ·{" "}
                  {item.status === "completing"
                    ? "Processing WebP…"
                    : item.status}
                </span>
              </div>
              <div className="upload-item-bar">
                <div className="progress-track">
                  <div
                    className={
                      item.status === "failed"
                        ? "progress-fill failed"
                        : item.status === "ready"
                          ? "progress-fill ready"
                          : "progress-fill"
                    }
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
                <span className="upload-pct">{item.progress}%</span>
              </div>
              {item.error && <p className="upload-error">{item.error}</p>}
            </li>
          ))}
          {items.length > 60 && (
            <li className="muted">
              …and {items.length - 60} more files in queue.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
