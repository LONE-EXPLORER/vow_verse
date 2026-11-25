"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type {
  GallerySummary,
  PhotoRecord,
  PhotoSelectionRecord,
} from "@vowverse/contracts";
import { Notice, StatusBadge } from "@vowverse/ui";
import { GalleryMasonry } from "@/components/GalleryMasonry";
import { GalleryUploader } from "@/components/GalleryUploader";
import { api, ApiError } from "@/lib/api";

interface GalleriesPanelProps {
  siteId: string;
  readOnly?: boolean;
}

export function GalleriesPanel({
  siteId,
  readOnly = false,
}: GalleriesPanelProps) {
  const [galleries, setGalleries] = useState<GallerySummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<PhotoRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selections, setSelections] = useState<PhotoSelectionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");

  // Create gallery form state
  const [title, setTitle] = useState("");
  const [password, setPassword] = useState("");
  const [watermarkText, setWatermarkText] = useState("");
  const [expiresAt, setExpiresAt] = useState("");

  const activeGallery =
    galleries.find((g) => g.id === selectedId) ?? galleries[0] ?? null;

  const loadGalleries = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await api.listGalleries(siteId);
      setGalleries(res.galleries);
      setSelectedId((prev) =>
        prev && res.galleries.some((g) => g.id === prev)
          ? prev
          : res.galleries[0]?.id ?? null,
      );
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not load galleries.");
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  const loadGalleryDetails = useCallback(
    async (galleryId: string) => {
      setErr("");
      try {
        const photoPage = await api.listGalleryPhotos(galleryId, { limit: 48 });
        setPhotos(photoPage.photos);
        setNextCursor(photoPage.nextCursor);
        if (!readOnly) {
          const selRes = await api.listGallerySelections(galleryId);
          setSelections(selRes.selections);
        }
      } catch (e) {
        setErr(
          e instanceof ApiError ? e.message : "Could not load gallery photos.",
        );
      }
    },
    [readOnly],
  );

  useEffect(() => {
    void loadGalleries();
  }, [loadGalleries]);

  useEffect(() => {
    if (activeGallery) {
      void loadGalleryDetails(activeGallery.id);
    } else {
      setPhotos([]);
      setSelections([]);
      setNextCursor(null);
    }
  }, [activeGallery?.id, loadGalleryDetails]);

  async function handleCreateGallery(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || !title.trim()) return;
    setBusy(true);
    setErr("");
    setNotice("");
    try {
      const expiresIso = expiresAt
        ? new Date(`${expiresAt}:00`).toISOString()
        : null;
      const res = await api.createGallery(siteId, {
        title: title.trim(),
        password: password.trim() || undefined,
        watermarkText: watermarkText.trim() || null,
        expiresAt: expiresIso,
        status: "published",
      });
      setGalleries((prev) => [res.gallery, ...prev]);
      setSelectedId(res.gallery.id);
      setTitle("");
      setPassword("");
      setWatermarkText("");
      setExpiresAt("");
      setNotice(`Gallery "${res.gallery.title}" created with private slug.`);
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "Could not create gallery.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadMore() {
    if (!activeGallery || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.listGalleryPhotos(activeGallery.id, {
        limit: 48,
        cursor: nextCursor,
      });
      setPhotos((prev) => [...prev, ...page.photos]);
      setNextCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleCleanupPending() {
    if (!activeGallery || readOnly) return;
    setBusy(true);
    setErr("");
    try {
      const res = await api.cleanupPendingUploads(activeGallery.id, 120);
      setNotice(
        `Cleaned up ${res.removedCount} abandoned pending upload(s) older than 2 hours.`,
      );
      await loadGalleries();
      await loadGalleryDetails(activeGallery.id);
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "Cleanup failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteGallery(galleryId: string) {
    if (readOnly) return;
    setBusy(true);
    setErr("");
    try {
      await api.deleteGallery(galleryId);
      setNotice("Gallery deleted.");
      await loadGalleries();
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "Could not delete gallery.");
    } finally {
      setBusy(false);
    }
  }

  const readyPhotos = photos.filter((p) => p.status === "ready");
  const failedPhotos = photos.filter((p) => p.status === "failed");

  return (
    <div className="galleries-panel">
      {err && <Notice tone="error">{err}</Notice>}
      {notice && <Notice>{notice}</Notice>}

      {!readOnly && (
        <form className="card gallery-create-form" onSubmit={handleCreateGallery}>
          <h2>Create Photographer Gallery</h2>
          <p className="muted">
            Every gallery receives an unguessable private slug. Optionally add a
            client password, expiration date, or proof watermark.
          </p>
          <div className="form-row">
            <label>
              Gallery title
              <input
                required
                placeholder="Haldi & Sangeet Proofs"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              Optional password (min 4 chars)
              <input
                type="password"
                minLength={4}
                placeholder="Leave blank for open link"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          </div>
          <div className="form-row">
            <label>
              Optional watermark text
              <input
                maxLength={80}
                placeholder="© Studio Proof — Do Not Reprint"
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
              />
            </label>
            <label>
              Optional expiry date &amp; time
              <input
                type="datetime-local"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
            </label>
          </div>
          <div>
            <button type="submit" className="btn btn-sm" disabled={busy}>
              {busy ? "Creating…" : "+ Create gallery"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="muted">Loading galleries…</p>
      ) : galleries.length === 0 ? (
        <div className="card">
          <p className="muted">
            No photo galleries yet. Create your first gallery above to start
            uploading high-resolution wedding albums.
          </p>
        </div>
      ) : (
        <div className="gallery-workspace">
          <div className="gallery-selector-row" role="tablist" aria-label="Site galleries">
            {galleries.map((g) => (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={activeGallery?.id === g.id}
                className={
                  activeGallery?.id === g.id
                    ? "btn btn-sm"
                    : "btn-ghost btn-sm"
                }
                onClick={() => setSelectedId(g.id)}
              >
                {g.title} ({g.readyCount}/{g.photoCount})
              </button>
            ))}
          </div>

          {activeGallery && (
            <div className="card gallery-detail-card">
              <div className="site-card-top">
                <div>
                  <h2>{activeGallery.title}</h2>
                  <p className="muted">
                    Client link:{" "}
                    <Link href={`/g/${activeGallery.slug}`} target="_blank">
                      /g/{activeGallery.slug} ↗
                    </Link>
                    {activeGallery.hasPassword ? " · Password protected" : ""}
                    {activeGallery.watermarkText
                      ? ` · Watermark: "${activeGallery.watermarkText}"`
                      : ""}
                    {activeGallery.expiresAt
                      ? ` · Expires ${new Date(activeGallery.expiresAt).toLocaleDateString()}`
                      : ""}
                  </p>
                </div>
                <div className="btn-row">
                  <StatusBadge
                    tone={activeGallery.status === "published" ? "live" : "draft"}
                  >
                    {activeGallery.status}
                  </StatusBadge>
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    onClick={() => {
                      const url =
                        typeof window !== "undefined"
                          ? `${window.location.origin}/g/${activeGallery.slug}`
                          : `/g/${activeGallery.slug}`;
                      navigator.clipboard
                        ?.writeText(url)
                        .then(() => setNotice("Client gallery link copied."));
                    }}
                  >
                    Copy client link
                  </button>
                  {!readOnly && (
                    <>
                      <button
                        type="button"
                        className="btn-ghost btn-xs"
                        disabled={busy}
                        onClick={handleCleanupPending}
                      >
                        Clean abandoned uploads
                      </button>
                      <button
                        type="button"
                        className="btn-danger btn-xs"
                        disabled={busy}
                        onClick={() => handleDeleteGallery(activeGallery.id)}
                      >
                        Delete gallery
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="rsvp-summary-grid">
                <div className="rsvp-stat">
                  <span>Total photos</span>
                  <strong>{activeGallery.photoCount}</strong>
                </div>
                <div className="rsvp-stat">
                  <span>Processed ready</span>
                  <strong>{activeGallery.readyCount}</strong>
                </div>
                <div className="rsvp-stat">
                  <span>Failed</span>
                  <strong>{activeGallery.failedCount}</strong>
                </div>
                <div className="rsvp-stat">
                  <span>Client picks</span>
                  <strong>{activeGallery.selectionCount}</strong>
                </div>
              </div>

              {!readOnly && (
                <GalleryUploader
                  galleryId={activeGallery.id}
                  onPhotoReady={(photo) => {
                    setPhotos((prev) => [
                      photo,
                      ...prev.filter((p) => p.id !== photo.id),
                    ]);
                    void loadGalleries();
                  }}
                />
              )}

              {failedPhotos.length > 0 && (
                <div className="failed-photos-box">
                  <h3>Failed processing ({failedPhotos.length})</h3>
                  <ul>
                    {failedPhotos.map((fp) => (
                      <li key={fp.id}>
                        <strong>{fp.filename}</strong> —{" "}
                        {fp.failureReason ?? "Corrupt or unsupported image"}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="gallery-grid-section">
                <h3>Ready Photos ({readyPhotos.length})</h3>
                <GalleryMasonry
                  photos={readyPhotos}
                  hasMore={Boolean(nextCursor)}
                  loadingMore={loadingMore}
                  onLoadMore={handleLoadMore}
                />
              </div>

              {!readOnly && (
                <div className="gallery-selections-section">
                  <div className="site-card-top">
                    <div>
                      <h3>Client Proofing Selections ({selections.length})</h3>
                      <p className="muted">
                        Export client-selected filenames and retouching notes for
                        Lightroom / Capture One.
                      </p>
                    </div>
                    <a
                      href={api.gallerySelectionsCsvUrl(activeGallery.id)}
                      className="btn-ghost btn-sm"
                    >
                      Export filenames CSV
                    </a>
                  </div>
                  {selections.length === 0 ? (
                    <p className="muted">
                      No client proofing selections submitted yet. Share the
                      client link above so the couple can pick their favorites.
                    </p>
                  ) : (
                    <div className="rsvp-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Filename</th>
                            <th>Client</th>
                            <th>Note</th>
                            <th>Submitted</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selections.map((sel) => (
                            <tr key={sel.id}>
                              <td>
                                <strong>{sel.filename}</strong>
                              </td>
                              <td>
                                {sel.clientName
                                  ? `${sel.clientName} (${sel.clientIdentity})`
                                  : sel.clientIdentity}
                              </td>
                              <td>{sel.note ?? "—"}</td>
                              <td>
                                {sel.submittedAt
                                  ? new Date(sel.submittedAt).toLocaleString()
                                  : "Draft pick"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
