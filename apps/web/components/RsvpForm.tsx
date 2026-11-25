"use client";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { CaptchaWidget, isCaptchaConfigured } from "./CaptchaWidget";

const HASH_PREFIX = "#rsvp-edit=";

function extractTokenFromInput(raw: string): string {
  const trimmed = raw.trim();
  const idx = trimmed.indexOf(HASH_PREFIX);
  if (idx !== -1) {
    try {
      return decodeURIComponent(trimmed.slice(idx + HASH_PREFIX.length).trim());
    } catch {
      return trimmed.slice(idx + HASH_PREFIX.length).trim();
    }
  }
  return trimmed;
}

export function RsvpForm({ slug }: { slug: string }) {
  const captchaRequired = isCaptchaConfigured();
  const [f, setF] = useState({
    name: "",
    email: "",
    phone: "",
    attending: "yes",
    guestCount: 1,
    message: "",
  });
  const [state, setState] = useState<"idle" | "loading" | "busy" | "done">("idle");
  const [wasUpdated, setWasUpdated] = useState(false);
  const [activeEditToken, setActiveEditToken] = useState<string | null>(null);
  const [showLookup, setShowLookup] = useState(false);
  const [lookupInput, setLookupInput] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const [err, setErr] = useState("");

  const loadExistingRsvp = useCallback(
    async (rawToken: string) => {
      const token = extractTokenFromInput(rawToken);
      if (token.length < 16) {
        setErr("Please paste your complete RSVP edit link or code.");
        return;
      }
      setState("loading");
      setErr("");
      try {
        const res = await api.getRsvpByEditToken(slug, token);
        setF({
          name: res.rsvp.name,
          email: res.rsvp.email ?? "",
          phone: res.rsvp.phone ?? "",
          attending: res.rsvp.attending ? "yes" : "no",
          guestCount: res.rsvp.guestCount,
          message: res.rsvp.message ?? "",
        });
        setActiveEditToken(token);
        setShowLookup(false);
        setLookupInput("");
        setState("idle");
      } catch (x) {
        setErr(
          x instanceof ApiError && x.status === 429
            ? "Too many attempts, please try again shortly."
            : "We couldn't find an RSVP for that edit link or code.",
        );
        setState("idle");
      }
    },
    [slug],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.hash.startsWith(HASH_PREFIX)) {
      const raw = window.location.hash.slice(HASH_PREFIX.length);
      try {
        const decoded = decodeURIComponent(raw);
        if (decoded.length >= 16) {
          void loadExistingRsvp(decoded);
        }
      } catch {
        // Ignore malformed hash fragments.
      }
    }
  }, [loadExistingRsvp]);

  const editLink =
    activeEditToken && typeof window !== "undefined"
      ? `${window.location.origin}/${slug}${HASH_PREFIX}${encodeURIComponent(activeEditToken)}`
      : null;

  async function copyEditLink() {
    if (!editLink || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(editLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (captchaRequired && !captchaToken) {
      setErr("Please complete the verification check before sending your RSVP.");
      return;
    }

    setState("busy");
    setErr("");
    const payload = {
      name: f.name,
      email: f.email || undefined,
      phone: f.phone || undefined,
      attending: f.attending === "yes",
      guestCount: Number(f.guestCount),
      message: f.message || undefined,
      ...(captchaToken ? { captchaToken } : {}),
    };

    try {
      if (activeEditToken) {
        await api.updateRsvp(slug, activeEditToken, payload);
        setWasUpdated(true);
      } else {
        const res = await api.submitRsvp(slug, payload);
        if (res.editToken) {
          setActiveEditToken(res.editToken);
        }
        setWasUpdated(Boolean(res.updated));
      }
      setState("done");
      setCaptchaToken(null);
      setCaptchaReset((n) => n + 1);
    } catch (x) {
      if (x instanceof ApiError) {
        if (x.status === 429) {
          setErr("Too many attempts, please try again shortly.");
        } else if (x.status === 409 && x.body?.error === "duplicate_rsvp") {
          setErr(
            "An RSVP with this email already exists. Click 'Update an existing RSVP' below and paste your edit link or code to change it.",
          );
          setShowLookup(true);
        } else if (
          x.body?.error === "captcha_required" ||
          x.body?.error === "captcha_failed"
        ) {
          setErr("Verification failed. Please complete the check and try again.");
        } else {
          setErr("Could not send RSVP. Please check your details.");
        }
      } else {
        setErr("Could not send RSVP. Please check your details.");
      }
      setCaptchaReset((n) => n + 1);
      setState("idle");
    }
  }

  if (state === "done") {
    return (
      <div className="rsvp-card rsvp-done" role="status">
        <h3>{wasUpdated ? "RSVP updated!" : "Thank you!"}</h3>
        <p className="muted">
          {wasUpdated
            ? "Your updated RSVP has been saved for the couple."
            : "Your RSVP has been received by the couple."}
        </p>
        {activeEditToken && (
          <div className="notice rsvp-edit-box">
            <p>
              <strong>Need to change your plans later?</strong> Save your private edit link:
            </p>
            {editLink && (
              <p className="rsvp-edit-link">
                <code>{editLink}</code>
              </p>
            )}
            <div className="btn-row">
              {editLink && (
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={copyEditLink}
                >
                  {copiedLink ? "Copied!" : "Copy edit link"}
                </button>
              )}
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => {
                  setState("idle");
                  setErr("");
                }}
              >
                Edit my RSVP
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <form className="rsvp-card form" onSubmit={submit}>
      {activeEditToken ? (
        <div className="notice">
          Editing your existing RSVP.{" "}
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setActiveEditToken(null);
              setF({
                name: "",
                email: "",
                phone: "",
                attending: "yes",
                guestCount: 1,
                message: "",
              });
              setErr("");
              if (typeof window !== "undefined" && window.location.hash.startsWith(HASH_PREFIX)) {
                window.history.replaceState(null, "", window.location.pathname + window.location.search);
              }
            }}
          >
            Submit a new RSVP instead
          </button>
        </div>
      ) : (
        <div>
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setShowLookup((v) => !v);
              setErr("");
            }}
          >
            {showLookup
              ? "Hide edit code lookup"
              : "Already RSVP'd? Update an existing RSVP"}
          </button>
          {showLookup && (
            <div className="form rsvp-lookup">
              <label>
                Paste your RSVP edit link or code
                <input
                  placeholder="Paste the private edit link or code you received"
                  value={lookupInput}
                  onChange={(e) => setLookupInput(e.target.value)}
                />
              </label>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  disabled={state === "loading"}
                  onClick={() => void loadExistingRsvp(lookupInput)}
                >
                  {state === "loading" ? "Loading…" : "Load my RSVP"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <label>
        Full name
        <input
          required
          placeholder="Your name"
          value={f.name}
          onChange={(e) => setF({ ...f, name: e.target.value })}
        />
      </label>
      <div className="form-row">
        <label>
          Email (optional)
          <input
            type="email"
            placeholder="you@example.com"
            value={f.email}
            onChange={(e) => setF({ ...f, email: e.target.value })}
          />
        </label>
        <label>
          Phone (optional)
          <input
            placeholder="+91 98765 43210"
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value })}
          />
        </label>
      </div>
      <div className="form-row">
        <label>
          Will you join us?
          <select
            value={f.attending}
            onChange={(e) => setF({ ...f, attending: e.target.value })}
          >
            <option value="yes">Joyfully accept</option>
            <option value="no">Regretfully decline</option>
          </select>
        </label>
        <label>
          Guests (1–10)
          <input
            type="number"
            min={1}
            max={10}
            value={f.guestCount}
            onChange={(e) => setF({ ...f, guestCount: Number(e.target.value) })}
          />
        </label>
      </div>
      <label>
        Blessings or dietary notes
        <textarea
          rows={3}
          placeholder="Share your wishes for the couple"
          value={f.message}
          onChange={(e) => setF({ ...f, message: e.target.value })}
        />
      </label>

      <CaptchaWidget onToken={setCaptchaToken} resetKey={captchaReset} />

      <button type="submit" disabled={state === "busy" || state === "loading"}>
        {state === "busy"
          ? activeEditToken
            ? "Saving…"
            : "Sending…"
          : activeEditToken
            ? "Update RSVP"
            : "Send RSVP"}
      </button>
      {err && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
    </form>
  );
}
