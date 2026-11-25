"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PhotoRecord } from "@vowverse/contracts";

interface GalleryMasonryProps {
  photos: PhotoRecord[];
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  /** Optional proofing mode: allows favoriting photos and adding notes. */
  proofing?: {
    selectedIds: Set<string>;
    notesByPhotoId: Record<string, string>;
    onToggleSelect: (photoId: string) => void;
    onNoteChange: (photoId: string, note: string) => void;
  };
}

function resolveDisplayUrls(photo: PhotoRecord) {
  const thumb = photo.variants.find((v) => v.kind === "thumb");
  const watermarked = photo.variants.find((v) => v.kind === "watermarked");
  const web = photo.variants.find((v) => v.kind === "web");
  const full = watermarked ?? web ?? thumb;
  const gridUrl = thumb?.url ?? full?.url ?? "";
  const fullUrl = full?.url ?? gridUrl;

  const srcSetParts: string[] = [];
  if (thumb?.url) srcSetParts.push(`${thumb.url} ${thumb.width}w`);
  if (full?.url && full.url !== thumb?.url) {
    srcSetParts.push(`${full.url} ${full.width}w`);
  }

  return {
    gridUrl,
    fullUrl,
    srcSet: srcSetParts.join(", "),
  };
}

export function GalleryMasonry({
  photos,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  proofing,
}: GalleryMasonryProps) {
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const activePhoto =
    lightboxIdx !== null && photos[lightboxIdx] ? photos[lightboxIdx] : null;

  const stepLightbox = useCallback(
    (delta: number) => {
      setZoomed(false);
      setLightboxIdx((curr) => {
        if (curr === null || photos.length === 0) return null;
        return (curr + delta + photos.length) % photos.length;
      });
    },
    [photos.length],
  );

  // Keyboard navigation in Lightbox (Left, Right, Escape, Z for zoom)
  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxIdx(null);
        setZoomed(false);
      } else if (e.key === "ArrowRight") {
        stepLightbox(1);
      } else if (e.key === "ArrowLeft") {
        stepLightbox(-1);
      } else if (e.key.toLowerCase() === "z") {
        setZoomed((z) => !z);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxIdx, stepLightbox]);

  if (photos.length === 0) {
    return (
      <p className="muted">
        No ready photos yet. Uploaded photos appear here automatically as soon
        as WebP derivatives finish processing.
      </p>
    );
  }

  return (
    <>
      <div className="masonry-grid" role="list" aria-label="Photo gallery">
        {photos.map((photo, index) => {
          const { gridUrl, srcSet } = resolveDisplayUrls(photo);
          const isSelected = proofing?.selectedIds.has(photo.id) ?? false;
          const aspect =
            photo.width && photo.height
              ? `${photo.width} / ${photo.height}`
              : "4 / 3";

          return (
            <article
              key={photo.id}
              role="listitem"
              className={isSelected ? "masonry-card selected" : "masonry-card"}
            >
              <button
                type="button"
                className="masonry-thumb-btn"
                onClick={() => {
                  setLightboxIdx(index);
                  setZoomed(false);
                }}
                aria-label={`Open ${photo.filename} in lightbox`}
              >
                {gridUrl ? (
                  <img
                    src={gridUrl}
                    srcSet={srcSet || undefined}
                    sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                    alt={photo.filename}
                    loading="lazy"
                    decoding="async"
                    style={{ aspectRatio: aspect }}
                  />
                ) : (
                  <div className="masonry-placeholder">{photo.status}</div>
                )}
              </button>

              <div className="masonry-card-bar">
                <span className="masonry-name" title={photo.filename}>
                  {photo.filename}
                </span>
                {proofing && (
                  <button
                    type="button"
                    className={
                      isSelected ? "fav-btn active" : "fav-btn"
                    }
                    aria-pressed={isSelected}
                    onClick={() => proofing.onToggleSelect(photo.id)}
                  >
                    {isSelected ? "♥ Selected" : "♡ Select"}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {hasMore && onLoadMore && (
        <div className="gallery-load-more">
          <button
            type="button"
            className="btn-ghost"
            disabled={loadingMore}
            onClick={onLoadMore}
          >
            {loadingMore ? "Loading more photos…" : "Load more photos"}
          </button>
        </div>
      )}

      {activePhoto && lightboxIdx !== null && (
        <div
          className="lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Viewing ${activePhoto.filename}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setLightboxIdx(null);
              setZoomed(false);
            }
          }}
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            if (touchStartX.current === null) return;
            const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
            const diff = endX - touchStartX.current;
            touchStartX.current = null;
            if (Math.abs(diff) > 45) {
              stepLightbox(diff < 0 ? 1 : -1);
            }
          }}
        >
          <div className="lightbox-topbar">
            <span className="lightbox-counter">
              {lightboxIdx + 1} / {photos.length} · {activePhoto.filename}
              {activePhoto.width && activePhoto.height
                ? ` (${activePhoto.width}×${activePhoto.height})`
                : ""}
            </span>
            <div className="btn-row">
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => setZoomed((z) => !z)}
              >
                {zoomed ? "Reset zoom" : "Zoom 2×"}
              </button>
              {proofing && (
                <button
                  type="button"
                  className={
                    proofing.selectedIds.has(activePhoto.id)
                      ? "btn btn-xs"
                      : "btn-ghost btn-xs"
                  }
                  onClick={() => proofing.onToggleSelect(activePhoto.id)}
                >
                  {proofing.selectedIds.has(activePhoto.id)
                    ? "♥ Selected"
                    : "♡ Favorite"}
                </button>
              )}
              <button
                type="button"
                className="btn-ghost btn-xs"
                onClick={() => {
                  setLightboxIdx(null);
                  setZoomed(false);
                }}
              >
                Close (Esc)
              </button>
            </div>
          </div>

          <div className="lightbox-stage">
            <button
              type="button"
              className="lightbox-nav prev"
              aria-label="Previous photo"
              onClick={() => stepLightbox(-1)}
            >
              ‹
            </button>
            <div className={zoomed ? "lightbox-img-wrap zoomed" : "lightbox-img-wrap"}>
              <img
                src={resolveDisplayUrls(activePhoto).fullUrl}
                alt={activePhoto.filename}
                onClick={() => setZoomed((z) => !z)}
              />
            </div>
            <button
              type="button"
              className="lightbox-nav next"
              aria-label="Next photo"
              onClick={() => stepLightbox(1)}
            >
              ›
            </button>
          </div>

          {proofing && (
            <div className="lightbox-proofing-bar">
              <input
                type="text"
                maxLength={500}
                placeholder="Add a retouching or album note for this photo…"
                value={proofing.notesByPhotoId[activePhoto.id] ?? ""}
                onChange={(e) => {
                  if (!proofing.selectedIds.has(activePhoto.id)) {
                    proofing.onToggleSelect(activePhoto.id);
                  }
                  proofing.onNoteChange(activePhoto.id, e.target.value);
                }}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}
