"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AuthUserSummary, TenantRole } from "@vowverse/contracts";
import { getTemplate } from "@vowverse/template-engine";
import { getTheme } from "@vowverse/themes";
import { Notice, StatusBadge, ThemeSwatchRow } from "@vowverse/ui";
import { RsvpPanel } from "@/components/RsvpPanel";
import {
  api,
  ApiError,
  type MemberRow,
  type RsvpRow,
  type SiteRow,
} from "@/lib/api";
import {
  canManageTeam,
  canMutateSite,
  isProtectedLastOwner,
} from "@/lib/studio-helpers";

function roleLabel(role: TenantRole): string {
  switch (role) {
    case "owner":
      return "Owner";
    case "cohost":
      return "Co-host (Editor)";
    case "viewer":
      return "Viewer";
  }
}

export default function Dashboard() {
  const router = useRouter();
  const [me, setMe] = useState<AuthUserSummary | null>(null);
  const [sites, setSites] = useState<SiteRow[] | null>(null);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [rsvps, setRsvps] = useState<Record<string, RsvpRow[]>>({});
  const [rsvpBusyId, setRsvpBusyId] = useState<string | null>(null);
  const [previewLinks, setPreviewLinks] = useState<
    Record<string, { url: string; expiresAt: string }>
  >({});
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteRole, setInviteRole] = useState<TenantRole>("cohost");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmRemoveMemberId, setConfirmRemoveMemberId] = useState<
    string | null
  >(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const [meRes, sitesRes, membersRes] = await Promise.all([
        api.me(),
        api.listSites(),
        api.listMembers(),
      ]);
      setMe(meRes.user);
      setSites(sitesRes.sites);
      setMembers(membersRes.members);
      setErr("");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        router.push("/login");
      } else {
        setErr("Could not reach the API server. Ensure the API is running.");
        setSites([]);
      }
    }
  }, [router]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setErr("");
    try {
      await fn();
      if (ok) setMsg(ok);
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Action failed");
    }
  };

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const isOwner = canManageTeam(me?.role);
  const canEdit = canMutateSite(me?.role);

  async function handleLoadRsvps(siteId: string) {
    setErr("");
    setRsvpBusyId(siteId);
    try {
      const res = await api.listRsvps(siteId);
      setRsvps((prev) => ({ ...prev, [siteId]: res.rsvps }));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not load RSVPs");
    } finally {
      setRsvpBusyId(null);
    }
  }

  async function handleCreatePreview(siteId: string) {
    setErr("");
    try {
      const res = await api.createPreview(siteId);
      const fullUrl = `${origin}${res.previewPath}`;
      setPreviewLinks((prev) => ({
        ...prev,
        [siteId]: { url: fullUrl, expiresAt: res.expiresAt },
      }));
      setMsg("Private 24-hour preview link generated.");
    } catch (e) {
      setErr(
        e instanceof ApiError ? e.message : "Could not generate preview link",
      );
    }
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    await act(async () => {
      await api.inviteMember({
        email: inviteEmail,
        name: inviteName || undefined,
        role: inviteRole,
      });
      setInviteEmail("");
      setInviteName("");
    }, "Team member invited.");
  }

  return (
    <div className="dash-shell">
      <header className="site-header">
        <Link href="/" className="brand-mark">
          Vowverse
        </Link>
        <nav className="site-nav" aria-label="Dashboard">
          {me && (
            <span className="nav-meta">
              {me.tenantName} · {roleLabel(me.role)}
            </span>
          )}
          <Link href="/demo">Live Demo</Link>
          {canEdit && (
            <Link href="/dashboard/sites/new" className="btn btn-sm">
              + Create invitation
            </Link>
          )}
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() =>
              act(
                () => api.logout().then(() => router.push("/login")),
                "",
              )
            }
          >
            Sign out
          </button>
        </nav>
      </header>

      <main className="dash">
        <div className="dash-header">
          <div>
            <h1>Your wedding invitations</h1>
            <p className="muted">
              Build drafts, share private 24h preview links, publish live, and
              manage guest RSVPs.
            </p>
          </div>
          {canEdit && (
            <Link href="/dashboard/sites/new" className="btn">
              + New invitation wizard
            </Link>
          )}
        </div>

        {me?.role === "viewer" && (
          <Notice>
            You have <strong>Viewer</strong> access on {me.tenantName}. You can
            preview invitations in Studio, while editing, publishing, and RSVP
            data require Co-host or Owner permissions.
          </Notice>
        )}

        {msg && <Notice>{msg}</Notice>}
        {err && <Notice tone="error">{err}</Notice>}
        {sites === null && <p className="muted">Loading your sites…</p>}

        {sites?.length === 0 && !err && (
          <div className="card empty-card">
            <h2>No invitations yet</h2>
            <p className="muted">
              Launch your first 3D wedding invitation in under 5 minutes with
              the guided wizard.
            </p>
            {canEdit && (
              <Link href="/dashboard/sites/new" className="btn">
                Start onboarding wizard
              </Link>
            )}
          </div>
        )}

        {sites?.map((s) => {
          const d = s.draft;
          const isPublished = s.publishedId !== null;
          const publicUrl = `${origin}/${s.slug}`;
          const preview = previewLinks[s.id];
          const tpl = getTemplate(d.template);
          const th = getTheme(d.theme);
          const rsvpList = rsvps[s.id];

          return (
            <article className="card site-card" key={s.id}>
              <div className="site-card-top">
                <div>
                  <ThemeSwatchRow theme={th} />
                  <h2>
                    {d.bride.firstName} &amp; {d.groom.firstName}
                  </h2>
                  <p className="muted">
                    /{s.slug} · {tpl.name} · {th.name}
                  </p>
                </div>
                <StatusBadge tone={isPublished ? "live" : "draft"}>
                  {isPublished ? "Published" : "Draft"}
                </StatusBadge>
              </div>

              <div className="btn-row">
                {canEdit ? (
                  <Link href={`/dashboard/sites/${s.id}`} className="btn btn-sm">
                    Edit in Studio
                  </Link>
                ) : (
                  <Link
                    href={`/dashboard/sites/${s.id}`}
                    className="btn-ghost btn-sm"
                  >
                    Preview in Studio
                  </Link>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => handleCreatePreview(s.id)}
                  >
                    Generate 24h preview link
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() =>
                      act(
                        () => api.publishSite(s.id),
                        `Published /${s.slug} live.`,
                      )
                    }
                  >
                    {isPublished ? "Republish draft" : "Publish live"}
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    disabled={rsvpBusyId === s.id}
                    onClick={() => {
                      if (rsvpList) {
                        setRsvps((prev) => {
                          const next = { ...prev };
                          delete next[s.id];
                          return next;
                        });
                      } else {
                        void handleLoadRsvps(s.id);
                      }
                    }}
                  >
                    {rsvpBusyId === s.id
                      ? "Loading RSVPs…"
                      : rsvpList
                        ? "Hide RSVPs"
                        : "View RSVPs"}
                  </button>
                )}
                {canEdit && (
                  <a href={api.csvUrl(s.id)} className="btn-ghost btn-sm">
                    Export CSV
                  </a>
                )}
                {isOwner &&
                  (confirmDeleteId === s.id ? (
                    <>
                      <button
                        type="button"
                        className="btn-danger btn-sm"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          act(() => api.deleteSite(s.id), "Site deleted.");
                        }}
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-danger btn-sm"
                      onClick={() => setConfirmDeleteId(s.id)}
                    >
                      Delete
                    </button>
                  ))}
              </div>

              {preview && (
                <div className="preview-box">
                  <strong>Private preview link (expires in 24h):</strong>{" "}
                  <a
                    href={preview.url}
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
                        ?.writeText(preview.url)
                        .then(() => setMsg("Preview link copied."))
                    }
                  >
                    Copy link
                  </button>
                </div>
              )}

              {isPublished && (
                <p className="share">
                  Public link:{" "}
                  <a
                    href={publicUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {publicUrl}
                  </a>{" "}
                  ·{" "}
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent("You're invited! " + publicUrl)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    WhatsApp
                  </a>{" "}
                  ·{" "}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() =>
                      navigator.clipboard
                        ?.writeText(publicUrl)
                        .then(() => setMsg("Public link copied."))
                    }
                  >
                    Copy
                  </button>
                </p>
              )}

              {rsvpList && (
                <RsvpPanel
                  siteId={s.id}
                  rsvps={rsvpList}
                  busy={rsvpBusyId === s.id}
                  onRefresh={() => handleLoadRsvps(s.id)}
                  onClose={() =>
                    setRsvps((prev) => {
                      const next = { ...prev };
                      delete next[s.id];
                      return next;
                    })
                  }
                />
              )}
            </article>
          );
        })}

        <section className="card team-card" aria-labelledby="team-heading">
          <h2 id="team-heading">Team &amp; Roles</h2>
          <p className="muted">
            Invite wedding planners or family members. Roles are enforced on
            every API route and database query.
          </p>
          <div className="role-guide">
            <span>
              <strong>Owner:</strong> Full access, team roles, site deletion
            </span>
            <span>
              <strong>Co-host (Editor):</strong> Edit studio, previews, publish,
              RSVPs &amp; CSV
            </span>
            <span>
              <strong>Viewer:</strong> Read-only site preview (no guest PII)
            </span>
          </div>

          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Email</th>
                <th>Role</th>
                {isOwner && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const isSelf = me?.userId === m.userId;
                const lockedLastOwner = isProtectedLastOwner(members, m.userId);
                return (
                  <tr key={m.userId}>
                    <td>
                      {m.name || "—"}
                      {isSelf && <span className="self-badge">You</span>}
                    </td>
                    <td>{m.email}</td>
                    <td>
                      {isOwner ? (
                        <select
                          aria-label={`Role for ${m.email}`}
                          value={m.role}
                          disabled={lockedLastOwner}
                          title={
                            lockedLastOwner
                              ? "Assign another Owner before changing this role"
                              : undefined
                          }
                          onChange={(e) =>
                            act(
                              () =>
                                api.updateMemberRole(
                                  m.userId,
                                  e.target.value as TenantRole,
                                ),
                              `Updated role for ${m.email}.`,
                            )
                          }
                        >
                          <option value="owner">Owner</option>
                          <option value="cohost">Co-host (Editor)</option>
                          <option value="viewer">Viewer</option>
                        </select>
                      ) : (
                        roleLabel(m.role)
                      )}
                    </td>
                    {isOwner && (
                      <td>
                        {confirmRemoveMemberId === m.userId ? (
                          <div className="btn-row">
                            <button
                              type="button"
                              className="btn-danger btn-xs"
                              onClick={() => {
                                setConfirmRemoveMemberId(null);
                                act(
                                  () => api.removeMember(m.userId),
                                  `Removed ${m.email}.`,
                                );
                              }}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-xs"
                              onClick={() => setConfirmRemoveMemberId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn-danger btn-sm"
                            disabled={lockedLastOwner}
                            title={
                              lockedLastOwner
                                ? "At least one Owner is required"
                                : undefined
                            }
                            onClick={() => setConfirmRemoveMemberId(m.userId)}
                          >
                            Remove
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>

          {isOwner && (
            <form className="invite-form" onSubmit={handleInvite}>
              <h3>Invite a team member</h3>
              <div className="invite-grid">
                <label>
                  Email
                  <input
                    type="email"
                    required
                    placeholder="planner@example.com"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                  />
                </label>
                <label>
                  Name (optional)
                  <input
                    placeholder="Asha"
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                  />
                </label>
                <label>
                  Role
                  <select
                    value={inviteRole}
                    onChange={(e) =>
                      setInviteRole(e.target.value as TenantRole)
                    }
                  >
                    <option value="cohost">Co-host (Editor)</option>
                    <option value="viewer">Viewer</option>
                    <option value="owner">Owner</option>
                  </select>
                </label>
                <button type="submit" className="btn">
                  Send invite
                </button>
              </div>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
