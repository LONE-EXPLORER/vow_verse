"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { PhotoRecord, PublicGalleryResponse } from "@vowverse/contracts";
import { Notice } from "@vowverse/ui";
import { GalleryMasonry } from "@/components/GalleryMasonry";
import { api, ApiError } from "@/lib/api";

export default function PublicGalleryPage() {
  const { slug } = useParams<{ slug: string }>();

  const [gallery, setGallery] = useState<PublicGalleryResponse | null>(null);
  const [photos, setPhotos] = useState<PhotoRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  // Keep password access token strictly in memory (never localStorage).
  const [accessToken, setAccessToken] = useState<string | undefined>(undefined);
  const [passwordInput, setPasswordInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");

  // Client proofing state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [notesByPhotoId, setNotesByPhotoId] = useState<Record<string, string>>(
    {},
  );
  const [clientName, setClientName] = useState("");
  const [clientIdentity, setClientIdentity] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [onlySelected, setOnlySelected] = useState(false);

  const loadGallery = useCallback(
    async (token?: string) => {
      setLoading(true);
      setErr("");
      try {
        const res = await api.getPublicGallery(slug, { token, limit: 48 });
        setGallery(res);
        setPhotos(res.photos);
        setNextCursor(res.nextCursor);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          setErr("This gallery could not be found or has expired.");
        } else {
          setErr(e instanceof ApiError ? e.message : "Could not load gallery.");
        }
      } finally {
        setLoading(false);
      }
    },
    [slug],
  );

  useEffect(() => {
    void loadGallery();
  }, [loadGallery]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (!passwordInput.trim()) return;
    setUnlocking(true);
    setErr("");
    try {
      const res = await api.unlockPublicGallery(slug, passwordInput);
      setAccessToken(res.token);
      setPasswordInput("");
      await loadGallery(res.token);
    } catch (x) {
      if (x instanceof ApiError && x.status === 403) {
        setErr("Incorrect gallery password. Please try again.");
      } else if (x instanceof ApiError && x.status === 429) {
        setErr("Too many attempts. Please wait a minute and try again.");
      } else {
        setErr("Could not unlock gallery.");
      }
    } finally {
      setUnlocking(false);
    }
  }

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.getPublicGallery(slug, {
        token: accessToken,
        cursor: nextCursor,
        limit: 48,
      });
      setPhotos((prev) => [...prev, ...res.photos]);
      setNextCursor(res.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }

  const toggleSelect = useCallback((photoId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(photoId)) next.delete(photoId);
      else next.add(photoId);
      return next;
    });
  }, []);

  const updateNote = useCallback((photoId: string, note: string) => {
    setNotesByPhotoId((prev) => ({ ...prev, [photoId]: note }));
  }, []);

  async function handleSubmitSelections(e: React.FormEvent) {
    e.preventDefault();
    if (selectedIds.size === 0) {
      setErr("Select at least one favorite photo before submitting.");
      return;
    }
    if (!clientIdentity.trim()) {
      setErr("Enter your email or phone so the photographer knows who submitted.");
      return;
    }

    setSubmitting(true);
    setErr("");
    setNotice("");
    try {
      const items = [...selectedIds].map((photoId) => ({
        photoId,
        note: notesByPhotoId[photoId]?.trim() || undefined,
      }));
      const res = await api.submitPublicSelections(
        slug,
        {
          clientIdentity: clientIdentity.trim(),
          clientName: clientName.trim() || undefined,
          items,
          finalize: true,
        },
        accessToken,
      );
      setNotice(
        `Submitted ${res.count} favorite photo(s) to your photographer! You can update your picks anytime before the gallery expires.`,
      );
    } catch (x) {
      setErr(
        x instanceof ApiError
          ? x.message
          : "Could not submit your photo selections.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const displayedPhotos = useMemo(
    () =>
      onlySelected ? photos.filter((p) => selectedIds.has(p.id)) : photos,
    [onlySelected, photos, selectedIds],
  );

  return (
    <div className="public-gallery-shell">
      <header className="site-header">
        <Link href="/" className="brand-mark">
          Vowverse Gallery
        </Link>
        {gallery && (
          <div className="nav-links">
            <span className="nav-meta">
              {gallery.totalPhotos} photos
              {gallery.expiresAt
                ? ` · Available until ${new Date(gallery.expiresAt).toLocaleDateString()}`
                : ""}
            </span>
          </div>
        )}
      </header>

      <main className="public-gallery-main">
        {loading ? (
          <p className="muted">Loading gallery…</p>
        ) : !gallery ? (
          <div className="card public-gallery-gate">
            <h1>Gallery Unavailable</h1>
            <p className="muted">
              {err || "This private gallery link is invalid or has expired."}
            </p>
          </div>
        ) : !gallery.unlocked ? (
          <form
            className="card public-gallery-gate"
            onSubmit={handleUnlock}
          >
            <h1>{gallery.title}</h1>
            <p className="muted">
              This private wedding gallery is protected with a password.
            </p>
            {err && <Notice tone="error">{err}</Notice>}
            <label>
              Gallery password
              <input
                type="password"
                required
                autoFocus
                placeholder="Enter password shared by your photographer"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
              />
            </label>
            <button type="submit" className="btn" disabled={unlocking}>
              {unlocking ? "Unlocking…" : "Unlock gallery"}
            </button>
          </form>
        ) : (
          <>
            <div className="public-gallery-hero">
              <div>
                <h1>{gallery.title}</h1>
                <p className="muted">
                  Click any photo to zoom, swipe, or add retouching notes. Tap{" "}
                  <strong>♡ Select</strong> to build your final album shortlist.
                </p>
              </div>
              <div className="btn-row">
                <button
                  type="button"
                  className={onlySelected ? "btn btn-sm" : "btn-ghost btn-sm"}
                  onClick={() => setOnlySelected((v) => !v)}
                >
                  {onlySelected
                    ? `Showing picks (${selectedIds.size})`
                    : `My picks (${selectedIds.size})`}
                </button>
              </div>
            </div>

            {err && <Notice tone="error">{err}</Notice>}
            {notice && <Notice>{notice}</Notice>}

            <GalleryMasonry
              photos={displayedPhotos}
              hasMore={Boolean(nextCursor) && !onlySelected}
              loadingMore={loadingMore}
              onLoadMore={handleLoadMore}
              proofing={{
                selectedIds,
                notesByPhotoId,
                onToggleSelect: toggleSelect,
                onNoteChange: updateNote,
              }}
            />

            <form
              className="card proofing-submit-bar"
              onSubmit={handleSubmitSelections}
            >
              <div>
                <h2>Submit Final Proofing Selection ({selectedIds.size})</h2>
                <p className="muted">
                  Send your selected filenames and comments directly to your
                  photographer.
                </p>
              </div>
              <div className="form-row">
                <label>
                  Your name
                  <input
                    placeholder="Ananya Sharma"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                  />
                </label>
                <label>
                  Your email or phone (required)
                  <input
                    required
                    placeholder="ananya@example.com"
                    value={clientIdentity}
                    onChange={(e) => setClientIdentity(e.target.value)}
                  />
                </label>
              </div>
              <button
                type="submit"
                className="btn"
                disabled={submitting || selectedIds.size === 0}
              >
                {submitting
                  ? "Submitting selection…"
                  : `Submit ${selectedIds.size} selected photo(s)`}
              </button>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
