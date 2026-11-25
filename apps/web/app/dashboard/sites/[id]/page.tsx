"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import type {
  AuthUserSummary,
  Locale,
  SceneId,
  Section,
  SectionKind,
  SiteDocument,
  TemplateId,
  ThemeId,
} from "@vowverse/contracts";
import { SCENE_LIST } from "@vowverse/scenes";
import {
  SECTION_DEFINITIONS,
  createDefaultSection,
} from "@vowverse/sections";
import { TEMPLATE_LIST, getTemplate } from "@vowverse/template-engine";
import { THEME_LIST } from "@vowverse/themes";
import { Notice, StatusBadge, ThemeSwatchRow } from "@vowverse/ui";
import { GalleriesPanel } from "@/components/GalleriesPanel";
import { InvitationView } from "@/components/InvitationView";
import { RsvpPanel } from "@/components/RsvpPanel";
import { api, ApiError, type RsvpRow } from "@/lib/api";
import {
  canMutateSite,
  slugifyNames,
  validateWizardStep,
} from "@/lib/studio-helpers";

interface EventDraft {
  id: string;
  name: string;
  startsAt: string;
  venue: string;
  mapUrl: string;
  dressCode: string;
}

interface EditorState {
  slug: string;
  template: TemplateId;
  theme: ThemeId;
  scene: SceneId;
  locale: Locale;
  brideFirst: string;
  brideLast: string;
  brideParents: string;
  groomFirst: string;
  groomLast: string;
  groomParents: string;
  hashtag: string;
  invocation: string;
  subtitle: string;
  coupleHeading: string;
  story: string;
  eventsHeading: string;
  eventsNote: string;
  sectionOrder: SectionKind[];
  events: EventDraft[];
}

const NEW_DRAFT_STORAGE_KEY = "vowverse:studio:new-draft:v1";

const EVENT_PRESETS = [
  { name: "Haldi", dressCode: "Yellow & Marigold" },
  { name: "Mehendi", dressCode: "Festive Green" },
  { name: "Sangeet", dressCode: "Indo-Western Glam" },
  { name: "Wedding & Pheras", dressCode: "Traditional Festive" },
  { name: "Reception", dressCode: "Formal Evening" },
];

function initialState(): EditorState {
  return {
    slug: "",
    template: "royal-heritage",
    theme: "traditional-indian",
    scene: "diya-mandap",
    locale: "en",
    brideFirst: "",
    brideLast: "",
    brideParents: "",
    groomFirst: "",
    groomLast: "",
    groomParents: "",
    hashtag: "",
    invocation: "॥ श्री गणेशाय नमः ॥",
    subtitle: "Together with their families, request the honour of your presence",
    coupleHeading: "The Couple",
    story: "",
    eventsHeading: "Celebrations",
    eventsNote: "All timings are in Indian Standard Time (IST).",
    sectionOrder: ["opening", "couple", "events"],
    events: [
      {
        id: "ev1",
        name: "Wedding",
        startsAt: "2027-02-14T19:00",
        venue: "",
        mapUrl: "",
        dressCode: "",
      },
    ],
  };
}

function stateFromSiteDocument(doc: SiteDocument): EditorState {
  const opening = doc.sections.find((s) => s.kind === "opening");
  const couple = doc.sections.find((s) => s.kind === "couple");
  const eventsSec = doc.sections.find((s) => s.kind === "events");
  const tpl = getTemplate(doc.template);

  return {
    slug: doc.slug,
    template: doc.template ?? "royal-heritage",
    theme: doc.theme ?? "traditional-indian",
    scene: doc.scene ?? tpl.defaultScene,
    locale: doc.locale ?? "en",
    brideFirst: doc.bride.firstName,
    brideLast: doc.bride.lastName ?? "",
    brideParents: doc.bride.parents ?? "",
    groomFirst: doc.groom.firstName,
    groomLast: doc.groom.lastName ?? "",
    groomParents: doc.groom.parents ?? "",
    hashtag: doc.hashtag ?? "",
    invocation:
      opening && opening.kind === "opening"
        ? opening.invocation
        : "॥ श्री गणेशाय नमः ॥",
    subtitle:
      opening && opening.kind === "opening" ? opening.subtitle ?? "" : "",
    coupleHeading:
      couple && couple.kind === "couple"
        ? couple.heading ?? "The Couple"
        : "The Couple",
    story: couple && couple.kind === "couple" ? couple.story ?? "" : "",
    eventsHeading:
      eventsSec && eventsSec.kind === "events"
        ? eventsSec.heading ?? "Celebrations"
        : "Celebrations",
    eventsNote:
      eventsSec && eventsSec.kind === "events" ? eventsSec.note ?? "" : "",
    sectionOrder: doc.sections.map((s) => s.kind),
    events: doc.events.map((e) => ({
      id: e.id,
      name: e.name,
      startsAt: e.startsAt.slice(0, 16),
      venue: e.venue,
      mapUrl: e.mapUrl ?? "",
      dressCode: e.dressCode ?? "",
    })),
  };
}

function buildSiteDocument(f: EditorState, forPreview = false): SiteDocument {
  const sections: Section[] = f.sectionOrder.map((kind) => {
    switch (kind) {
      case "opening":
        return {
          kind: "opening",
          invocation: f.invocation || "॥ श्री गणेशाय नमः ॥",
          subtitle: f.subtitle.trim() || undefined,
        };
      case "couple":
        return {
          kind: "couple",
          heading: f.coupleHeading.trim() || undefined,
          story: f.story.trim() || undefined,
        };
      case "events":
        return {
          kind: "events",
          heading: f.eventsHeading.trim() || undefined,
          note: f.eventsNote.trim() || undefined,
        };
    }
  });

  return {
    schemaVersion: 1,
    slug: f.slug || (forPreview ? "your-wedding" : ""),
    template: f.template,
    theme: f.theme,
    scene: f.scene,
    locale: f.locale,
    bride: {
      firstName: f.brideFirst.trim() || (forPreview ? "Ananya" : ""),
      lastName: f.brideLast.trim() || undefined,
      parents: f.brideParents.trim() || undefined,
    },
    groom: {
      firstName: f.groomFirst.trim() || (forPreview ? "Rohan" : ""),
      lastName: f.groomLast.trim() || undefined,
      parents: f.groomParents.trim() || undefined,
    },
    hashtag: f.hashtag.trim() || undefined,
    events: f.events.map((e, i) => ({
      id: e.id || `ev${i + 1}`,
      name: e.name.trim() || (forPreview ? "Wedding Ceremony" : ""),
      venue:
        e.venue.trim() || (forPreview ? "The Palace Courtyard, Udaipur" : ""),
      startsAt:
        e.startsAt.length === 16
          ? `${e.startsAt}:00+05:30`
          : e.startsAt || "2027-02-14T19:00:00+05:30",
      mapUrl: e.mapUrl.trim() || undefined,
      dressCode: e.dressCode.trim() || undefined,
    })),
    sections:
      sections.length > 0 ? sections : [createDefaultSection("opening")],
  };
}

const WIZARD_STEPS = [
  { num: 1, title: "Couple & Link" },
  { num: 2, title: "Events & Venue" },
  { num: 3, title: "Design & 3D Theme" },
  { num: 4, title: "Sections & Launch" },
] as const;

export default function SiteStudioPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const isNew = id === "new";

  const [me, setMe] = useState<AuthUserSummary | null>(null);
  const [f, setF] = useState<EditorState>(initialState);
  const [savedSnapshot, setSavedSnapshot] = useState<EditorState | null>(null);
  const [isPublished, setIsPublished] = useState(false);
  const [slugTouched, setSlugTouched] = useState(false);
  const [mode, setMode] = useState<"wizard" | "studio">(
    isNew ? "wizard" : "studio",
  );
  const [studioTab, setStudioTab] = useState<"editor" | "rsvps" | "galleries">(
    "editor",
  );
  const [rsvps, setRsvps] = useState<RsvpRow[] | null>(null);
  const [rsvpsBusy, setRsvpsBusy] = useState(false);
  const [step, setStep] = useState(1);
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">(
    "desktop",
  );
  const [preview3d, setPreview3d] = useState(false);
  const [mobileTab, setMobileTab] = useState<"edit" | "preview">("edit");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");
  const [previewLink, setPreviewLink] = useState<string | null>(null);

  // Restore local draft when starting a new invitation.
  useEffect(() => {
    if (!isNew || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(NEW_DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<EditorState>;
        setF((prev) => ({ ...prev, ...parsed }));
        if (parsed.slug) setSlugTouched(true);
      }
    } catch {
      // Ignore malformed local drafts.
    }
  }, [isNew]);

  // Persist local draft while editing a new invitation.
  useEffect(() => {
    if (!isNew || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(NEW_DRAFT_STORAGE_KEY, JSON.stringify(f));
    } catch {
      // Ignore storage quota errors.
    }
  }, [isNew, f]);

  // Load current user role + existing site draft.
  useEffect(() => {
    let active = true;
    api
      .me()
      .then(({ user }) => {
        if (active) setMe(user);
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof ApiError && e.status === 401 && !isNew) {
          router.push("/login");
        }
      });

    if (isNew) return () => { active = false; };

    api
      .getSite(id)
      .then(({ site }) => {
        if (!active) return;
        const loaded = stateFromSiteDocument(site.draft);
        setF(loaded);
        setSavedSnapshot(loaded);
        setIsPublished(site.publishedId !== null);
        setSlugTouched(true);
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof ApiError && e.status === 401) router.push("/login");
        else setErr("Could not load site draft.");
      });

    return () => {
      active = false;
    };
  }, [id, isNew, router]);

  const readOnly = me !== null && !canMutateSite(me.role);
  const isDirty = useMemo(() => {
    if (!savedSnapshot) return false;
    return JSON.stringify(f) !== JSON.stringify(savedSnapshot);
  }, [f, savedSnapshot]);

  const loadRsvps = useCallback(async () => {
    if (isNew || readOnly) return;
    setRsvpsBusy(true);
    setErr("");
    try {
      const res = await api.listRsvps(id);
      setRsvps(res.rsvps);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not load RSVPs.");
    } finally {
      setRsvpsBusy(false);
    }
  }, [id, isNew, readOnly]);

  const setField = <K extends keyof EditorState>(k: K, v: EditorState[K]) => {
    if (readOnly) return;
    setF((prev) => {
      const next = { ...prev, [k]: v };
      if (isNew && !slugTouched && (k === "brideFirst" || k === "groomFirst")) {
        const bride = k === "brideFirst" ? String(v) : prev.brideFirst;
        const groom = k === "groomFirst" ? String(v) : prev.groomFirst;
        if (bride.trim() && groom.trim()) {
          next.slug = slugifyNames(bride, groom);
        }
      }
      return next;
    });
  };

  const setEv = (idx: number, k: keyof EventDraft, v: string) => {
    if (readOnly) return;
    setF((p) => ({
      ...p,
      events: p.events.map((e, j) => (j === idx ? { ...e, [k]: v } : e)),
    }));
  };

  const addEvent = (preset?: { name: string; dressCode: string }) => {
    if (readOnly) return;
    setF((p) => ({
      ...p,
      events: [
        ...p.events,
        {
          id: `ev${p.events.length + 1}`,
          name: preset?.name ?? "",
          startsAt:
            p.events[p.events.length - 1]?.startsAt ?? "2027-02-14T19:00",
          venue: p.events[0]?.venue ?? "",
          mapUrl: "",
          dressCode: preset?.dressCode ?? "",
        },
      ],
    }));
  };

  const toggleSection = (kind: SectionKind) => {
    if (readOnly || SECTION_DEFINITIONS[kind].required) return;
    setF((p) => {
      const exists = p.sectionOrder.includes(kind);
      return {
        ...p,
        sectionOrder: exists
          ? p.sectionOrder.filter((k) => k !== kind)
          : [...p.sectionOrder, kind],
      };
    });
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    if (readOnly) return;
    setF((p) => {
      const target = index + delta;
      if (target < 0 || target >= p.sectionOrder.length) return p;
      const copy = [...p.sectionOrder];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item!);
      return { ...p, sectionOrder: copy };
    });
  };

  const goToStep = (targetStep: number) => {
    if (targetStep > step) {
      for (let s = step; s < targetStep; s++) {
        const problem = validateWizardStep(s, f);
        if (problem) {
          setStep(s);
          setErr(problem);
          return;
        }
      }
    }
    setErr("");
    setStep(targetStep);
  };

  const previewDoc = useMemo(() => buildSiteDocument(f, true), [f]);

  async function saveSite(action: "draft" | "preview" | "publish") {
    if (readOnly) return;
    const step1Err = validateWizardStep(1, f);
    if (step1Err) {
      setErr(step1Err);
      if (mode === "wizard") setStep(1);
      return;
    }
    const step2Err = validateWizardStep(2, f);
    if (step2Err) {
      setErr(step2Err);
      if (mode === "wizard") setStep(2);
      return;
    }

    setBusy(true);
    setErr("");
    setNotice("");
    try {
      const doc = buildSiteDocument(f, false);
      const res = isNew
        ? await api.createSite(doc)
        : await api.updateSite(id, doc);
      const savedId = res.site.id;

      if (isNew && typeof window !== "undefined") {
        window.localStorage.removeItem(NEW_DRAFT_STORAGE_KEY);
      }
      setSavedSnapshot(stateFromSiteDocument(res.site.draft));

      if (action === "publish") {
        await api.publishSite(savedId);
        setIsPublished(true);
        setNotice(`Published live at /${res.site.slug}!`);
        router.push("/dashboard");
        return;
      }

      if (action === "preview") {
        const prev = await api.createPreview(savedId);
        const origin =
          typeof window !== "undefined" ? window.location.origin : "";
        setPreviewLink(`${origin}${prev.previewPath}`);
        setNotice("Draft saved & private 24-hour preview link created.");
        if (isNew) {
          router.replace(`/dashboard/sites/${savedId}`);
        }
        return;
      }

      setNotice("Draft saved.");
      if (isNew) {
        router.push("/dashboard");
      }
    } catch (x) {
      if (x instanceof ApiError) {
        if (x.status === 401) {
          setErr("Please sign in first to save or publish your invitation.");
        } else if (x.status === 403) {
          setErr("Your account has Viewer access and cannot edit invitations.");
        } else if (x.status === 409) {
          setErr("That link name is already taken. Try a different slug.");
        } else {
          const issues = x.body?.issues
            ?.map((i: { path: string; message: string }) => `${i.path}: ${i.message}`)
            .join("; ");
          setErr(issues || x.message);
        }
      } else {
        setErr(
          "Could not reach the API server. Sign in and ensure the API is running.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  const showCoupleFields = mode === "studio" || step === 1;
  const showEventFields = mode === "studio" || step === 2;
  const showDesignFields = mode === "studio" || step === 3;
  const showSectionFields = mode === "studio" || step === 4;

  return (
    <div className="studio-shell">
      <header className="site-header studio-header">
        <div className="studio-header-left">
          <Link href="/dashboard" className="brand-mark">
            ← Dashboard
          </Link>
          <span className="studio-title">
            {isNew ? "New Wedding Invitation" : `Editing /${f.slug}`}
          </span>
          {!isNew && (
            <StatusBadge tone={isPublished ? "live" : "draft"}>
              {isPublished ? "Published" : "Draft"}
            </StatusBadge>
          )}
          {isDirty && !readOnly && (
            <span className="nav-meta">· Unsaved changes</span>
          )}
        </div>
        <div className="studio-header-actions">
          {!isNew && (
            <div className="studio-subtabs" role="tablist" aria-label="Site workspace">
              <button
                type="button"
                role="tab"
                aria-selected={studioTab === "editor"}
                className={
                  studioTab === "editor" ? "btn btn-sm" : "btn-ghost btn-sm"
                }
                onClick={() => setStudioTab("editor")}
              >
                Studio Editor
              </button>
              {!readOnly && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={studioTab === "rsvps"}
                  className={
                    studioTab === "rsvps" ? "btn btn-sm" : "btn-ghost btn-sm"
                  }
                  onClick={() => {
                    setStudioTab("rsvps");
                    if (rsvps === null) void loadRsvps();
                  }}
                >
                  Guest RSVPs
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={studioTab === "galleries"}
                className={
                  studioTab === "galleries" ? "btn btn-sm" : "btn-ghost btn-sm"
                }
                onClick={() => setStudioTab("galleries")}
              >
                Photo Galleries
              </button>
            </div>
          )}
          {isNew && !readOnly && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => setMode(mode === "wizard" ? "studio" : "wizard")}
            >
              {mode === "wizard" ? "Full studio view" : "Guided wizard"}
            </button>
          )}
          {isDirty && savedSnapshot && !readOnly && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => {
                setF(savedSnapshot);
                setNotice("Reverted unsaved changes.");
              }}
            >
              Discard
            </button>
          )}
          {!readOnly && (
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={busy}
                onClick={() => saveSite("draft")}
              >
                Save draft
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={busy}
                onClick={() => saveSite("preview")}
              >
                24h preview link
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => saveSite("publish")}
              >
                {busy ? "Working…" : "Publish live"}
              </button>
            </>
          )}
        </div>
      </header>

      {studioTab === "galleries" && !isNew ? (
        <main className="dash">
          <div className="dash-header">
            <div>
              <h1>Photo Galleries · /{f.slug}</h1>
              <p className="muted">
                Upload wedding albums straight to private storage, auto-strip
                EXIF/GPS, and share password-protected proofing links.
              </p>
            </div>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => setStudioTab("editor")}
            >
              ← Back to Studio Editor
            </button>
          </div>
          <GalleriesPanel siteId={id} readOnly={readOnly} />
        </main>
      ) : studioTab === "rsvps" && !isNew && !readOnly ? (
        <main className="dash">
          <div className="dash-header">
            <div>
              <h1>Guest RSVPs · /{f.slug}</h1>
              <p className="muted">
                Track attendance, guest counts, messages, and export CSV for
                your venue team.
              </p>
            </div>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => setStudioTab("editor")}
            >
              ← Back to Studio Editor
            </button>
          </div>
          {err && <Notice tone="error">{err}</Notice>}
          <div className="card">
            {rsvps === null ? (
              <p className="muted">Loading guest responses…</p>
            ) : (
              <RsvpPanel
                siteId={id}
                rsvps={rsvps}
                busy={rsvpsBusy}
                onRefresh={loadRsvps}
              />
            )}
          </div>
        </main>
      ) : (
        <>
          <div className="mobile-tab-bar" role="tablist" aria-label="Editor views">
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === "edit"}
              className={mobileTab === "edit" ? "tab-btn active" : "tab-btn"}
              onClick={() => setMobileTab("edit")}
            >
              Edit Details
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === "preview"}
              className={mobileTab === "preview" ? "tab-btn active" : "tab-btn"}
              onClick={() => setMobileTab("preview")}
            >
              Live Preview
            </button>
          </div>

          <div className="studio-grid">
            <section
              className={
                mobileTab === "edit"
                  ? "studio-editor"
                  : "studio-editor hide-mobile"
              }
              aria-label="Invitation editor"
            >
              {readOnly && (
                <Notice>
                  Read-only mode: your <strong>Viewer</strong> role can inspect
                  this invitation and preview it across desktop and mobile, but
                  editing or publishing requires Owner or Co-host access.
                </Notice>
              )}

              {mode === "wizard" && (
                <nav className="wizard-steps" aria-label="Onboarding steps">
                  {WIZARD_STEPS.map((ws) => (
                    <button
                      key={ws.num}
                      type="button"
                      className={
                        step === ws.num
                          ? "wizard-step active"
                          : step > ws.num
                            ? "wizard-step done"
                            : "wizard-step"
                      }
                      onClick={() => goToStep(ws.num)}
                    >
                      <span className="step-num">{ws.num}</span>
                      <span>{ws.title}</span>
                    </button>
                  ))}
                </nav>
              )}

              {notice && <Notice>{notice}</Notice>}
              {previewLink && (
                <div className="preview-box">
                  <strong>Private 24h preview ready:</strong>{" "}
                  <a
                    href={previewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open preview →
                  </a>{" "}
                  ·{" "}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() =>
                      navigator.clipboard
                        ?.writeText(previewLink)
                        .then(() =>
                          setNotice("Preview link copied to clipboard."),
                        )
                    }
                  >
                    Copy link
                  </button>
                </div>
              )}
              {err && <Notice tone="error">{err}</Notice>}

              <form
                className="studio-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (readOnly) return;
                  if (mode === "wizard" && step < 4) {
                    goToStep(step + 1);
                  } else {
                    void saveSite("draft");
                  }
                }}
              >
                {showCoupleFields && (
                  <div className="editor-panel">
                    <h2>1. Couple &amp; Invitation Link</h2>
                    <div className="form-row">
                      <label>
                        Bride first name
                        <input
                          required
                          disabled={readOnly}
                          placeholder="Ananya"
                          value={f.brideFirst}
                          onChange={(e) =>
                            setField("brideFirst", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Bride last name (optional)
                        <input
                          disabled={readOnly}
                          placeholder="Sharma"
                          value={f.brideLast}
                          onChange={(e) =>
                            setField("brideLast", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    <div className="form-row">
                      <label>
                        Groom first name
                        <input
                          required
                          disabled={readOnly}
                          placeholder="Rohan"
                          value={f.groomFirst}
                          onChange={(e) =>
                            setField("groomFirst", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Groom last name (optional)
                        <input
                          disabled={readOnly}
                          placeholder="Verma"
                          value={f.groomLast}
                          onChange={(e) =>
                            setField("groomLast", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    <div className="form-row">
                      <label>
                        Bride&apos;s parents (optional)
                        <input
                          disabled={readOnly}
                          placeholder="D/o Mr. & Mrs. Sharma"
                          value={f.brideParents}
                          onChange={(e) =>
                            setField("brideParents", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Groom&apos;s parents (optional)
                        <input
                          disabled={readOnly}
                          placeholder="S/o Mr. & Mrs. Verma"
                          value={f.groomParents}
                          onChange={(e) =>
                            setField("groomParents", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    <div className="form-row">
                      <label>
                        Public link slug (a-z, 0-9, -)
                        <input
                          required
                          placeholder="ananya-weds-rohan"
                          value={f.slug}
                          disabled={!isNew || readOnly}
                          onChange={(e) => {
                            setSlugTouched(true);
                            setField(
                              "slug",
                              e.target.value
                                .toLowerCase()
                                .replace(/[^a-z0-9-]/g, ""),
                            );
                          }}
                        />
                      </label>
                      <label>
                        Wedding hashtag
                        <input
                          disabled={readOnly}
                          placeholder="#AnRoForever"
                          value={f.hashtag}
                          onChange={(e) => setField("hashtag", e.target.value)}
                        />
                      </label>
                    </div>
                    <label>
                      Invitation language
                      <select
                        disabled={readOnly}
                        value={f.locale}
                        onChange={(e) =>
                          setField("locale", e.target.value as Locale)
                        }
                      >
                        <option value="en">English (en)</option>
                        <option value="hi">Hindi / Devanagari (hi)</option>
                      </select>
                    </label>
                  </div>
                )}

                {showEventFields && (
                  <div className="editor-panel">
                    <h2>2. Celebrations &amp; Venues</h2>
                    {!readOnly && (
                      <div className="preset-row">
                        <span className="muted">Quick-add event:</span>
                        {EVENT_PRESETS.map((preset) => (
                          <button
                            key={preset.name}
                            type="button"
                            className="btn-ghost btn-xs"
                            onClick={() => addEvent(preset)}
                          >
                            + {preset.name}
                          </button>
                        ))}
                      </div>
                    )}
                    {f.events.map((ev, i) => (
                      <fieldset
                        key={`${ev.id}-${i}`}
                        className="event-fieldset"
                      >
                        <legend>Event {i + 1}</legend>
                        <div className="form-row">
                          <label>
                            Event name
                            <input
                              required
                              disabled={readOnly}
                              placeholder="Wedding Ceremony"
                              value={ev.name}
                              onChange={(e) => setEv(i, "name", e.target.value)}
                            />
                          </label>
                          <label>
                            Date &amp; time (IST)
                            <input
                              type="datetime-local"
                              required
                              disabled={readOnly}
                              value={ev.startsAt}
                              onChange={(e) =>
                                setEv(i, "startsAt", e.target.value)
                              }
                            />
                          </label>
                        </div>
                        <label>
                          Venue
                          <input
                            required
                            disabled={readOnly}
                            placeholder="The Leela Palace, Udaipur"
                            value={ev.venue}
                            onChange={(e) => setEv(i, "venue", e.target.value)}
                          />
                        </label>
                        <div className="form-row">
                          <label>
                            Dress code (optional)
                            <input
                              disabled={readOnly}
                              placeholder="Royal Traditional"
                              value={ev.dressCode}
                              onChange={(e) =>
                                setEv(i, "dressCode", e.target.value)
                              }
                            />
                          </label>
                          <label>
                            Map URL (optional)
                            <input
                              type="url"
                              disabled={readOnly}
                              placeholder="https://maps.google.com/..."
                              value={ev.mapUrl}
                              onChange={(e) =>
                                setEv(i, "mapUrl", e.target.value)
                              }
                            />
                          </label>
                        </div>
                        {!readOnly && f.events.length > 1 && (
                          <button
                            type="button"
                            className="btn-danger btn-xs"
                            onClick={() =>
                              setF((p) => ({
                                ...p,
                                events: p.events.filter((_, j) => j !== i),
                              }))
                            }
                          >
                            Remove event
                          </button>
                        )}
                      </fieldset>
                    ))}
                    {!readOnly && (
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => addEvent()}
                      >
                        + Add custom event
                      </button>
                    )}
                  </div>
                )}

                {showDesignFields && (
                  <div className="editor-panel">
                    <h2>3. Template, Theme &amp; 3D Scene</h2>
                    <div className="picker-block">
                      <h3>Layout Template</h3>
                      <div className="picker-grid">
                        {TEMPLATE_LIST.map((tpl) => {
                          const active = f.template === tpl.id;
                          return (
                            <button
                              key={tpl.id}
                              type="button"
                              disabled={readOnly}
                              className={
                                active ? "picker-card active" : "picker-card"
                              }
                              aria-pressed={active}
                              onClick={() => {
                                setF((p) => ({
                                  ...p,
                                  template: tpl.id,
                                  scene: tpl.defaultScene,
                                }));
                              }}
                            >
                              <strong>{tpl.name}</strong>
                              <span>{tpl.tagline}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="picker-block">
                      <h3>Color Theme</h3>
                      <div className="picker-grid">
                        {THEME_LIST.map((th) => {
                          const active = f.theme === th.id;
                          return (
                            <button
                              key={th.id}
                              type="button"
                              disabled={readOnly}
                              className={
                                active ? "picker-card active" : "picker-card"
                              }
                              aria-pressed={active}
                              onClick={() => setField("theme", th.id)}
                            >
                              <ThemeSwatchRow theme={th} />
                              <strong>{th.name}</strong>
                              <span>{th.tagline}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="picker-block">
                      <h3>3D Centerpiece Scene</h3>
                      <div className="picker-grid">
                        {SCENE_LIST.map((sc) => {
                          const active = f.scene === sc.id;
                          return (
                            <button
                              key={sc.id}
                              type="button"
                              disabled={readOnly}
                              className={
                                active ? "picker-card active" : "picker-card"
                              }
                              aria-pressed={active}
                              onClick={() => setField("scene", sc.id)}
                            >
                              <strong>{sc.name}</strong>
                              <span>{sc.description}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {showSectionFields && (
                  <div className="editor-panel">
                    <h2>4. Sections &amp; Copy</h2>

                    <div className="section-order-list">
                      <h3>Section order</h3>
                      {f.sectionOrder.map((kind, idx) => {
                        const def = SECTION_DEFINITIONS[kind];
                        return (
                          <div key={kind} className="section-order-row">
                            <div>
                              <strong>{def.label}</strong>
                              <p className="muted">{def.description}</p>
                            </div>
                            {!readOnly && (
                              <div className="btn-row">
                                <button
                                  type="button"
                                  className="btn-ghost btn-xs"
                                  disabled={idx === 0}
                                  onClick={() => moveSection(idx, -1)}
                                >
                                  Up
                                </button>
                                <button
                                  type="button"
                                  className="btn-ghost btn-xs"
                                  disabled={idx === f.sectionOrder.length - 1}
                                  onClick={() => moveSection(idx, 1)}
                                >
                                  Down
                                </button>
                                {!def.required && (
                                  <button
                                    type="button"
                                    className="btn-danger btn-xs"
                                    onClick={() => toggleSection(kind)}
                                  >
                                    Hide
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {!readOnly &&
                        (["couple", "events"] as SectionKind[])
                          .filter((k) => !f.sectionOrder.includes(k))
                          .map((k) => (
                            <button
                              key={k}
                              type="button"
                              className="btn-ghost btn-xs"
                              onClick={() => toggleSection(k)}
                            >
                              + Restore {SECTION_DEFINITIONS[k].label}
                            </button>
                          ))}
                    </div>

                    <label>
                      Opening invocation
                      <input
                        disabled={readOnly}
                        value={f.invocation}
                        onChange={(e) => setField("invocation", e.target.value)}
                      />
                    </label>
                    <label>
                      Opening subtitle
                      <input
                        disabled={readOnly}
                        value={f.subtitle}
                        onChange={(e) => setField("subtitle", e.target.value)}
                      />
                    </label>
                    <div className="form-row">
                      <label>
                        Couple section heading
                        <input
                          disabled={readOnly}
                          value={f.coupleHeading}
                          onChange={(e) =>
                            setField("coupleHeading", e.target.value)
                          }
                        />
                      </label>
                      <label>
                        Events section heading
                        <input
                          disabled={readOnly}
                          value={f.eventsHeading}
                          onChange={(e) =>
                            setField("eventsHeading", e.target.value)
                          }
                        />
                      </label>
                    </div>
                    <label>
                      Your story
                      <textarea
                        rows={3}
                        disabled={readOnly}
                        placeholder="Share how you met and what this celebration means to you"
                        value={f.story}
                        onChange={(e) => setField("story", e.target.value)}
                      />
                    </label>
                    <label>
                      Events note
                      <input
                        disabled={readOnly}
                        value={f.eventsNote}
                        onChange={(e) => setField("eventsNote", e.target.value)}
                      />
                    </label>
                  </div>
                )}

                {mode === "wizard" && !readOnly && (
                  <div className="wizard-nav">
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={step === 1}
                      onClick={() => goToStep(Math.max(1, step - 1))}
                    >
                      ← Back
                    </button>
                    {step < 4 ? (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => goToStep(Math.min(4, step + 1))}
                      >
                        Continue →
                      </button>
                    ) : (
                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn-ghost"
                          disabled={busy}
                          onClick={() => saveSite("preview")}
                        >
                          Save &amp; get 24h preview
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          onClick={() => saveSite("publish")}
                        >
                          {busy ? "Publishing…" : "Create & publish live"}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </form>
            </section>

            <aside
              className={
                mobileTab === "preview"
                  ? "studio-preview"
                  : "studio-preview hide-mobile"
              }
              aria-label="Live invitation preview"
            >
              <div className="preview-toolbar">
                <span>
                  Live Preview · <strong>/{previewDoc.slug}</strong>
                </span>
                <div className="btn-row">
                  <button
                    type="button"
                    className={
                      preview3d ? "btn btn-xs" : "btn-ghost btn-xs"
                    }
                    aria-pressed={preview3d}
                    onClick={() => setPreview3d((v) => !v)}
                  >
                    {preview3d ? "3D On" : "2D Fast"}
                  </button>
                  <button
                    type="button"
                    className={
                      previewDevice === "desktop"
                        ? "btn btn-xs"
                        : "btn-ghost btn-xs"
                    }
                    onClick={() => setPreviewDevice("desktop")}
                  >
                    Desktop
                  </button>
                  <button
                    type="button"
                    className={
                      previewDevice === "mobile"
                        ? "btn btn-xs"
                        : "btn-ghost btn-xs"
                    }
                    onClick={() => setPreviewDevice("mobile")}
                  >
                    Mobile
                  </button>
                </div>
              </div>
              <div className="preview-stage">
                <div
                  className={
                    previewDevice === "mobile"
                      ? "preview-frame preview-frame-mobile"
                      : "preview-frame"
                  }
                >
                  <InvitationView
                    doc={previewDoc}
                    disable3d={!preview3d}
                    previewBanner={{ label: "Live Studio Preview" }}
                  />
                </div>
              </div>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
