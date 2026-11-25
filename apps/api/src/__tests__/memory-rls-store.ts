import { randomBytes, randomUUID } from "node:crypto";
import {
  SiteDocument,
  type AuthUserSummary,
  type CreateDriveImportItemInput,
  type GalleryStatus,
  type GallerySummary,
  type ImportItemRecord,
  type ImportItemStatus,
  type ImportJobDetail,
  type ImportJobStatus,
  type ImportJobSummary,
  type PhotoRecord,
  type PhotoSelectionInput,
  type PhotoSelectionRecord,
  type PhotoStatus,
  type PhotoVariantKind,
  type PhotoVariantRecord,
  type PublishedSiteResponse,
  type RsvpInput,
  type RsvpRecord,
  type SiteSummary,
  type TenantMemberSummary,
  type TenantRole,
} from "@vowverse/contracts";
import { normalizeSlug } from "../crypto";
import {
  DuplicateRsvpError,
  GalleryLimitError,
  LastOwnerError,
  SlugConflictError,
  type AuthRepository,
  type GalleryAuthRecord,
  type GalleryRepository,
  type ImportJobRepository,
  type MemberRepository,
  type OtpChallengeRecord,
  type PhotoJobRecord,
  type PreviewSnapshotRecord,
  type RsvpRepository,
  type SessionRecord,
  type SiteRepository,
  type UpsertAccountInput,
} from "../repositories/types";

interface StoredUser {
  id: string;
  email: string;
  name: string | null;
}

interface StoredTenant {
  id: string;
  slug: string;
  name: string;
}

interface StoredMembership {
  tenantId: string;
  userId: string;
  role: TenantRole;
  createdAt: Date;
}

interface StoredSession {
  id: string;
  userId: string;
  tenantId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

interface StoredSite {
  id: string;
  tenantId: string;
  ownerId: string;
  slug: string;
  draft: SiteDocument;
  publishedId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredVersion {
  id: string;
  tenantId: string;
  siteId: string;
  kind: "preview" | "published";
  document: SiteDocument;
  createdBy: string;
  createdAt: Date;
  expiresAt: Date | null;
}

interface StoredGallery {
  id: string;
  tenantId: string;
  siteId: string;
  ownerId: string;
  title: string;
  slug: string;
  passwordHash: string | null;
  status: GalleryStatus;
  watermarkText: string | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredPhoto {
  id: string;
  tenantId: string;
  galleryId: string;
  filename: string;
  originalKey: string;
  status: PhotoStatus;
  failureReason: string | null;
  width: number | null;
  height: number | null;
  size: number;
  mime: string;
  checksum: string | null;
  takenAt: Date | null;
  variants: PhotoVariantRecord[];
  createdAt: Date;
  updatedAt: Date;
}

interface StoredSelection {
  id: string;
  tenantId: string;
  galleryId: string;
  photoId: string;
  clientIdentity: string;
  clientName: string | null;
  note: string | null;
  submittedAt: Date | null;
  createdAt: Date;
}

interface StoredImportJob {
  id: string;
  tenantId: string;
  galleryId: string;
  photographerId: string;
  status: ImportJobStatus;
  totalCount: number;
  queuedCount: number;
  copyingCount: number;
  doneCount: number;
  failedCount: number;
  needsReauthCount: number;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredImportItem {
  id: string;
  tenantId: string;
  jobId: string;
  galleryId: string;
  driveFileId: string;
  name: string;
  mime: string;
  size: number;
  status: ImportItemStatus;
  attempts: number;
  error: string | null;
  gcsObject: string | null;
  photoId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * In-memory repository implementing the same tenant-scoping contract as
 * Postgres RLS (`app.tenant_id`), recording every tenant context switch
 * so tests can assert tenant isolation end-to-end without a live DB.
 */
export class InMemoryRlsStore
  implements AuthRepository, SiteRepository, RsvpRepository, MemberRepository
{
  private readonly users = new Map<string, StoredUser>();
  private readonly tenants = new Map<string, StoredTenant>();
  private readonly memberships: StoredMembership[] = [];
  private readonly challenges = new Map<string, OtpChallengeRecord>();
  private readonly sessions = new Map<string, StoredSession>();
  private readonly sites = new Map<string, StoredSite>();
  private readonly versions = new Map<string, StoredVersion>();
  private readonly rsvps = new Map<
    string,
    RsvpRecord & { tenantId: string; editTokenHash: string }
  >();
  private readonly galleries = new Map<string, StoredGallery>();
  private readonly photos = new Map<string, StoredPhoto>();
  private readonly selections = new Map<string, StoredSelection>();
  private readonly importJobs = new Map<string, StoredImportJob>();
  private readonly importItems = new Map<string, StoredImportItem>();

  public readonly tenantContextLog: string[] = [];

  private runWithTenantContext<T>(tenantId: string, fn: (scopedTenantId: string) => T): T {
    if (!tenantId) {
      throw new Error("Missing app.tenant_id context");
    }
    this.tenantContextLog.push(tenantId);
    return fn(tenantId);
  }

  private toSiteSummary(site: StoredSite): SiteSummary {
    return {
      id: site.id,
      tenantId: site.tenantId,
      ownerId: site.ownerId,
      slug: site.slug,
      draft: structuredClone(site.draft),
      publishedId: site.publishedId,
      createdAt: site.createdAt.toISOString(),
      updatedAt: site.updatedAt.toISOString(),
    };
  }

  async createOtpChallenge(input: {
    email: string;
    codeHash: string;
    expiresAt: Date;
  }): Promise<OtpChallengeRecord> {
    const now = new Date();
    for (const existing of this.challenges.values()) {
      if (existing.email === input.email && existing.consumedAt === null) {
        existing.consumedAt = now;
      }
    }

    const rec: OtpChallengeRecord = {
      id: randomUUID(),
      email: input.email,
      codeHash: input.codeHash,
      attempts: 0,
      expiresAt: input.expiresAt,
      consumedAt: null,
      createdAt: now,
    };
    this.challenges.set(rec.id, rec);
    return rec;
  }

  async findLatestOtpChallenge(email: string): Promise<OtpChallengeRecord | null> {
    const matching = [...this.challenges.values()]
      .reverse()
      .filter((c) => c.email === email)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return matching[0] ?? null;
  }

  async claimOtpAttempt(input: {
    id: string;
    email: string;
    maxAttempts: number;
  }): Promise<boolean> {
    const rec = this.challenges.get(input.id);
    if (
      !rec ||
      rec.email !== input.email ||
      rec.consumedAt !== null ||
      rec.expiresAt.getTime() <= Date.now() ||
      rec.attempts >= input.maxAttempts
    ) {
      return false;
    }
    rec.attempts += 1;
    return true;
  }

  async consumeOtpChallenge(input: { id: string; email: string }): Promise<boolean> {
    const rec = this.challenges.get(input.id);
    if (!rec || rec.email !== input.email || rec.consumedAt !== null) return false;
    rec.consumedAt = new Date();
    return true;
  }

  async countOtpChallengesSince(email: string, since: Date): Promise<number> {
    return [...this.challenges.values()].filter(
      (c) => c.email === email && c.createdAt.getTime() >= since.getTime(),
    ).length;
  }

  async findAccountByEmail(email: string): Promise<AuthUserSummary | null> {
    const normalized = email.trim().toLowerCase();
    const user = [...this.users.values()].find((u) => u.email === normalized);
    if (!user) return null;
    const membership = this.memberships.find((m) => m.userId === user.id);
    if (!membership) return null;
    const tenant = this.tenants.get(membership.tenantId);
    if (!tenant) return null;
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      role: membership.role,
    };
  }

  async findOrCreateCoupleAccount(
    input: UpsertAccountInput,
  ): Promise<AuthUserSummary> {
    const email = input.email.trim().toLowerCase();
    let user = [...this.users.values()].find((u) => u.email === email);
    if (!user) {
      user = { id: randomUUID(), email, name: input.name ?? null };
      this.users.set(user.id, user);
    } else if (input.name) {
      user.name = input.name;
    }

    const existingMembership = this.memberships.find(
      (m) => m.userId === user.id,
    );
    if (existingMembership) {
      const tenant = this.tenants.get(existingMembership.tenantId)!;
      return {
        userId: user.id,
        email: user.email,
        name: user.name,
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        tenantName: tenant.name,
        role: existingMembership.role,
      };
    }

    const localPart = email.split("@")[0] ?? "couple";
    const tenantName = `${localPart}'s Wedding`;
    const tenantSlug = `${(normalizeSlug(localPart) || "couple").slice(0, 40)}-${randomBytes(3).toString("hex")}`;

    if ([...this.tenants.values()].some((t) => t.slug === tenantSlug)) {
      throw new SlugConflictError(tenantSlug);
    }

    const tenant: StoredTenant = {
      id: randomUUID(),
      slug: tenantSlug,
      name: tenantName,
    };

    return this.runWithTenantContext(tenant.id, (scopedTenantId) => {
      this.tenants.set(scopedTenantId, tenant);
      this.memberships.push({
        tenantId: scopedTenantId,
        userId: user.id,
        role: "owner",
        createdAt: new Date(),
      });
      return {
        userId: user.id,
        email: user.email,
        name: user.name,
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        tenantName: tenant.name,
        role: "owner",
      };
    });
  }

  async createSession(input: {
    userId: string;
    tenantId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<{ id: string }> {
    const session: StoredSession = {
      id: randomUUID(),
      userId: input.userId,
      tenantId: input.tenantId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
    };
    this.sessions.set(session.id, session);
    return { id: session.id };
  }

  async findActiveSessionByTokenHash(
    tokenHash: string,
  ): Promise<SessionRecord | null> {
    const session = [...this.sessions.values()].find(
      (s) => s.tokenHash === tokenHash,
    );
    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      return null;
    }

    return this.runWithTenantContext(session.tenantId, (scopedTenantId) => {
      const membership = this.memberships.find(
        (m) => m.tenantId === scopedTenantId && m.userId === session.userId,
      );
      const user = this.users.get(session.userId);
      const tenant = this.tenants.get(scopedTenantId);
      if (!membership || !user || !tenant) {
        return null;
      }

      return {
        sessionId: session.id,
        userId: user.id,
        email: user.email,
        name: user.name,
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        tenantName: tenant.name,
        role: membership.role,
        expiresAt: session.expiresAt,
      };
    });
  }

  async revokeSession(input: { sessionId: string; userId: string }): Promise<void> {
    const session = this.sessions.get(input.sessionId);
    if (session && session.userId === input.userId) session.revokedAt = new Date();
  }

  async listByTenant(tenantId: string): Promise<SiteSummary[]> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) =>
      [...this.sites.values()]
        .filter((s) => s.tenantId === scopedTenantId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((s) => this.toSiteSummary(s)),
    );
  }

  async getById(tenantId: string, siteId: string): Promise<SiteSummary | null> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) => {
      const site = this.sites.get(siteId);
      if (!site || site.tenantId !== scopedTenantId) return null;
      return this.toSiteSummary(site);
    });
  }

  async create(
    tenantId: string,
    ownerId: string,
    document: SiteDocument,
  ): Promise<SiteSummary> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) => {
      if ([...this.sites.values()].some((s) => s.slug === document.slug)) {
        throw new SlugConflictError(document.slug);
      }
      const now = new Date();
      const site: StoredSite = {
        id: randomUUID(),
        tenantId: scopedTenantId,
        ownerId,
        slug: document.slug,
        draft: SiteDocument.parse(document),
        publishedId: null,
        createdAt: now,
        updatedAt: now,
      };
      this.sites.set(site.id, site);
      return this.toSiteSummary(site);
    });
  }

  async update(
    tenantId: string,
    siteId: string,
    document: SiteDocument,
  ): Promise<SiteSummary | null> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) => {
      const site = this.sites.get(siteId);
      if (!site || site.tenantId !== scopedTenantId) return null;

      if (
        [...this.sites.values()].some(
          (s) => s.slug === document.slug && s.id !== siteId,
        )
      ) {
        throw new SlugConflictError(document.slug);
      }

      site.slug = document.slug;
      site.draft = SiteDocument.parse(document);
      site.updatedAt = new Date();
      return this.toSiteSummary(site);
    });
  }

  async remove(tenantId: string, siteId: string): Promise<boolean> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) => {
      const site = this.sites.get(siteId);
      if (!site || site.tenantId !== scopedTenantId) return false;
      this.sites.delete(siteId);
      return true;
    });
  }

  async publish(
    tenantId: string,
    siteId: string,
    actorUserId: string,
  ): Promise<{ site: SiteSummary; versionId: string } | null> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) => {
      const site = this.sites.get(siteId);
      if (!site || site.tenantId !== scopedTenantId) return null;

      const version: StoredVersion = {
        id: randomUUID(),
        tenantId: scopedTenantId,
        siteId: site.id,
        kind: "published",
        document: SiteDocument.parse(site.draft),
        createdBy: actorUserId,
        createdAt: new Date(),
        expiresAt: null,
      };
      this.versions.set(version.id, version);
      site.publishedId = version.id;
      site.updatedAt = new Date();
      return { site: this.toSiteSummary(site), versionId: version.id };
    });
  }

  async createPreview(
    tenantId: string,
    siteId: string,
    actorUserId: string,
    expiresAt: Date,
  ): Promise<{ site: SiteSummary; versionId: string; expiresAt: string } | null> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) => {
      const site = this.sites.get(siteId);
      if (!site || site.tenantId !== scopedTenantId) return null;

      const version: StoredVersion = {
        id: randomUUID(),
        tenantId: scopedTenantId,
        siteId: site.id,
        kind: "preview",
        document: SiteDocument.parse(site.draft),
        createdBy: actorUserId,
        createdAt: new Date(),
        expiresAt,
      };
      this.versions.set(version.id, version);
      return {
        site: this.toSiteSummary(site),
        versionId: version.id,
        expiresAt: expiresAt.toISOString(),
      };
    });
  }

  async getPreviewSnapshot(
    siteId: string,
    versionId: string,
  ): Promise<PreviewSnapshotRecord | null> {
    const version = this.versions.get(versionId);
    if (!version || version.kind !== "preview" || version.siteId !== siteId) {
      return null;
    }
    if (version.expiresAt && version.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    return {
      siteId: version.siteId,
      versionId: version.id,
      expiresAt: (
        version.expiresAt ?? new Date(Date.now() + 86_400_000)
      ).toISOString(),
      document: structuredClone(version.document),
    };
  }

  async getPublishedBySlug(slug: string): Promise<PublishedSiteResponse | null> {
    const site = [...this.sites.values()].find(
      (s) => s.slug === slug && s.publishedId !== null,
    );
    if (!site || !site.publishedId) return null;
    const version = this.versions.get(site.publishedId);
    if (!version || version.kind !== "published") return null;

    return {
      slug: site.slug,
      versionId: version.id,
      publishedAt: version.createdAt.toISOString(),
      document: structuredClone(version.document),
    };
  }

  private stripStoredRsvp(
    rec: RsvpRecord & { tenantId: string; editTokenHash: string },
  ): RsvpRecord {
    const { tenantId: _t, editTokenHash: _h, ...out } = rec;
    return out;
  }

  async submit(
    slug: string,
    input: RsvpInput,
    editTokenHash: string,
  ): Promise<RsvpRecord | null> {
    const site = [...this.sites.values()].find(
      (x) => x.slug === slug && x.publishedId !== null,
    );
    if (!site) return null;

    const email = input.email ? input.email.trim().toLowerCase() : null;
    if (
      email !== null &&
      [...this.rsvps.values()].some(
        (r) => r.siteId === site.id && r.email === email,
      )
    ) {
      throw new DuplicateRsvpError();
    }

    const now = new Date().toISOString();
    const rec = {
      id: randomUUID(),
      tenantId: site.tenantId,
      siteId: site.id,
      name: input.name,
      email,
      phone: input.phone ?? null,
      attending: input.attending,
      guestCount: input.guestCount ?? 1,
      message: input.message ?? null,
      editTokenHash,
      createdAt: now,
      updatedAt: now,
    };
    this.rsvps.set(rec.id, rec);
    return this.stripStoredRsvp(rec);
  }

  async getByEditTokenHash(
    slug: string,
    editTokenHash: string,
  ): Promise<RsvpRecord | null> {
    const site = [...this.sites.values()].find(
      (x) => x.slug === slug && x.publishedId !== null,
    );
    if (!site) return null;

    const found = [...this.rsvps.values()].find(
      (r) => r.siteId === site.id && r.editTokenHash === editTokenHash,
    );
    return found ? this.stripStoredRsvp(found) : null;
  }

  async updateByEditTokenHash(
    slug: string,
    editTokenHash: string,
    input: RsvpInput,
  ): Promise<RsvpRecord | null> {
    const site = [...this.sites.values()].find(
      (x) => x.slug === slug && x.publishedId !== null,
    );
    if (!site) return null;

    const found = [...this.rsvps.values()].find(
      (r) => r.siteId === site.id && r.editTokenHash === editTokenHash,
    );
    if (!found) return null;

    const email = input.email ? input.email.trim().toLowerCase() : null;
    if (
      email !== null &&
      [...this.rsvps.values()].some(
        (r) => r.siteId === site.id && r.id !== found.id && r.email === email,
      )
    ) {
      throw new DuplicateRsvpError();
    }

    found.name = input.name;
    found.email = email;
    found.phone = input.phone ?? null;
    found.attending = input.attending;
    found.guestCount = input.guestCount ?? 1;
    found.message = input.message ?? null;
    found.updatedAt = new Date().toISOString();
    return this.stripStoredRsvp(found);
  }

  async listBySite(tenantId: string, siteId: string): Promise<RsvpRecord[]> {
    return this.runWithTenantContext(tenantId, (t) =>
      [...this.rsvps.values()]
        .filter((r) => r.tenantId === t && r.siteId === siteId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((r) => this.stripStoredRsvp(r)),
    );
  }

  async listMembers(tenantId: string): Promise<TenantMemberSummary[]> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) =>
      this.memberships
        .filter((m) => m.tenantId === scopedTenantId)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((m) => {
          const user = this.users.get(m.userId)!;
          return {
            userId: m.userId,
            email: user.email,
            name: user.name,
            role: m.role,
            createdAt: m.createdAt.toISOString(),
          };
        }),
    );
  }

  async inviteMember(
    tenantId: string,
    input: { email: string; role: TenantRole; name?: string },
  ): Promise<TenantMemberSummary> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) => {
      const email = input.email.trim().toLowerCase();
      let user = [...this.users.values()].find((u) => u.email === email);
      if (!user) {
        user = { id: randomUUID(), email, name: input.name ?? null };
        this.users.set(user.id, user);
      } else if (input.name) {
        user.name = input.name;
      }

      const existing = this.memberships.find(
        (m) => m.tenantId === scopedTenantId && m.userId === user.id,
      );
      if (existing) {
        existing.role = input.role;
        return {
          userId: user.id,
          email: user.email,
          name: user.name,
          role: existing.role,
          createdAt: existing.createdAt.toISOString(),
        };
      }

      const createdAt = new Date();
      this.memberships.push({
        tenantId: scopedTenantId,
        userId: user.id,
        role: input.role,
        createdAt,
      });
      return {
        userId: user.id,
        email: user.email,
        name: user.name,
        role: input.role,
        createdAt: createdAt.toISOString(),
      };
    });
  }

  async updateMemberRole(
    tenantId: string,
    userId: string,
    role: TenantRole,
  ): Promise<TenantMemberSummary | null> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) => {
      const existing = this.memberships.find(
        (m) => m.tenantId === scopedTenantId && m.userId === userId,
      );
      if (!existing) return null;

      if (existing.role === "owner" && role !== "owner") {
        const ownerCount = this.memberships.filter(
          (m) => m.tenantId === scopedTenantId && m.role === "owner",
        ).length;
        if (ownerCount <= 1) {
          throw new LastOwnerError();
        }
      }

      existing.role = role;
      const user = this.users.get(existing.userId)!;
      return {
        userId: existing.userId,
        email: user.email,
        name: user.name,
        role: existing.role,
        createdAt: existing.createdAt.toISOString(),
      };
    });
  }

  async removeMember(tenantId: string, userId: string): Promise<boolean> {
    return this.runWithTenantContext(tenantId, (scopedTenantId) => {
      const idx = this.memberships.findIndex(
        (m) => m.tenantId === scopedTenantId && m.userId === userId,
      );
      if (idx === -1) return false;

      const existing = this.memberships[idx]!;
      if (existing.role === "owner") {
        const ownerCount = this.memberships.filter(
          (m) => m.tenantId === scopedTenantId && m.role === "owner",
        ).length;
        if (ownerCount <= 1) {
          throw new LastOwnerError();
        }
      }

      this.memberships.splice(idx, 1);
      return true;
    });
  }

  private toGallerySummary(g: StoredGallery): GallerySummary {
    const photos = [...this.photos.values()].filter(
      (p) => p.galleryId === g.id && p.tenantId === g.tenantId,
    );
    const selectionCount = [...this.selections.values()].filter(
      (s) => s.galleryId === g.id && s.tenantId === g.tenantId,
    ).length;
    return {
      id: g.id,
      tenantId: g.tenantId,
      siteId: g.siteId,
      ownerId: g.ownerId,
      title: g.title,
      slug: g.slug,
      hasPassword: Boolean(g.passwordHash),
      status: g.status,
      watermarkText: g.watermarkText,
      expiresAt: g.expiresAt ? g.expiresAt.toISOString() : null,
      photoCount: photos.length,
      readyCount: photos.filter((p) => p.status === "ready").length,
      failedCount: photos.filter((p) => p.status === "failed").length,
      selectionCount,
      createdAt: g.createdAt.toISOString(),
      updatedAt: g.updatedAt.toISOString(),
    };
  }

  private toPhotoRecord(p: StoredPhoto): PhotoRecord {
    return {
      id: p.id,
      galleryId: p.galleryId,
      filename: p.filename,
      originalKey: p.originalKey,
      status: p.status,
      failureReason: p.failureReason,
      width: p.width,
      height: p.height,
      size: p.size,
      mime: p.mime,
      checksum: p.checksum,
      takenAt: p.takenAt ? p.takenAt.toISOString() : null,
      variants: structuredClone(p.variants),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  /** Returns a GalleryRepository view backed by this tenant-isolated store. */
  galleryRepo(): GalleryRepository {
    return {
      listBySite: async (tenantId, siteId) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) =>
          [...this.galleries.values()]
            .filter((g) => g.tenantId === scopedTenantId && g.siteId === siteId)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .map((g) => this.toGallerySummary(g)),
        ),
      getById: async (tenantId, galleryId) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const g = this.galleries.get(galleryId);
          if (!g || g.tenantId !== scopedTenantId) return null;
          return this.toGallerySummary(g);
        }),
      create: async (tenantId, siteId, ownerId, input) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const site = this.sites.get(siteId);
          if (!site || site.tenantId !== scopedTenantId) return null;
          if ([...this.galleries.values()].some((g) => g.slug === input.slug)) {
            throw new SlugConflictError(input.slug);
          }
          const now = new Date();
          const rec: StoredGallery = {
            id: randomUUID(),
            tenantId: scopedTenantId,
            siteId,
            ownerId,
            title: input.title,
            slug: input.slug,
            passwordHash: input.passwordHash,
            status: input.status,
            watermarkText: input.watermarkText,
            expiresAt: input.expiresAt,
            createdAt: now,
            updatedAt: now,
          };
          this.galleries.set(rec.id, rec);
          return this.toGallerySummary(rec);
        }),
      update: async (tenantId, galleryId, input) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const g = this.galleries.get(galleryId);
          if (!g || g.tenantId !== scopedTenantId) return null;
          if (input.title !== undefined) g.title = input.title;
          if (input.status !== undefined) g.status = input.status;
          if (input.passwordHash !== undefined) g.passwordHash = input.passwordHash;
          if (input.watermarkText !== undefined) {
            g.watermarkText = input.watermarkText;
          }
          if (input.expiresAt !== undefined) g.expiresAt = input.expiresAt;
          g.updatedAt = new Date();
          return this.toGallerySummary(g);
        }),
      remove: async (tenantId, galleryId) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const g = this.galleries.get(galleryId);
          if (!g || g.tenantId !== scopedTenantId) return false;
          this.galleries.delete(galleryId);
          for (const [pid, p] of this.photos) {
            if (p.galleryId === galleryId) this.photos.delete(pid);
          }
          for (const [sid, s] of this.selections) {
            if (s.galleryId === galleryId) this.selections.delete(sid);
          }
          for (const [jid, j] of this.importJobs) {
            if (j.galleryId === galleryId) this.importJobs.delete(jid);
          }
          for (const [iid, it] of this.importItems) {
            if (it.galleryId === galleryId) this.importItems.delete(iid);
          }
          return true;
        }),
      listPhotos: async (tenantId, galleryId, opts) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const g = this.galleries.get(galleryId);
          if (!g || g.tenantId !== scopedTenantId) return null;
          const limit = Math.min(100, Math.max(1, opts?.limit ?? 48));
          const all = [...this.photos.values()]
            .filter(
              (p) =>
                p.tenantId === scopedTenantId &&
                p.galleryId === galleryId &&
                (!opts?.status || p.status === opts.status),
            )
            .sort(
              (a, b) =>
                b.createdAt.getTime() - a.createdAt.getTime() ||
                b.id.localeCompare(a.id),
            );
          const startIdx = opts?.cursor
            ? all.findIndex((p) => p.id === opts.cursor) + 1
            : 0;
          const slice = all.slice(startIdx, startIdx + limit + 1);
          const hasMore = slice.length > limit;
          const page = hasMore ? slice.slice(0, limit) : slice;
          return {
            photos: page.map((p) => this.toPhotoRecord(p)),
            nextCursor: hasMore ? page[page.length - 1]!.id : null,
            total: all.length,
          };
        }),
      createPendingPhoto: async (tenantId, galleryId, input) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const g = this.galleries.get(galleryId);
          if (!g || g.tenantId !== scopedTenantId) return null;
          const activeCount = [...this.photos.values()].filter(
            (p) =>
              p.tenantId === scopedTenantId &&
              p.galleryId === galleryId &&
              p.status !== "failed",
          ).length;
          if (activeCount >= input.maxPhotos) {
            throw new GalleryLimitError(input.maxPhotos);
          }
          const now = new Date();
          const rec: StoredPhoto = {
            id: input.id,
            tenantId: scopedTenantId,
            galleryId,
            filename: input.filename,
            originalKey: input.originalKey,
            status: "pending",
            failureReason: null,
            width: null,
            height: null,
            size: input.size,
            mime: input.mime,
            checksum: null,
            takenAt: null,
            variants: [],
            createdAt: now,
            updatedAt: now,
          };
          this.photos.set(rec.id, rec);
          return this.toPhotoRecord(rec);
        }),
      getPhotoForTenant: async (tenantId, photoId) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const p = this.photos.get(photoId);
          if (!p || p.tenantId !== scopedTenantId) return null;
          const g = this.galleries.get(p.galleryId);
          if (!g || g.tenantId !== scopedTenantId) return null;
          return {
            photo: this.toPhotoRecord(p),
            tenantId: p.tenantId,
            watermarkText: g.watermarkText,
          };
        }),
      markPhotoUploaded: async (tenantId, photoId, input) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const p = this.photos.get(photoId);
          if (!p || p.tenantId !== scopedTenantId) return null;
          p.status = "uploaded";
          p.size = input.size;
          p.mime = input.mime;
          p.checksum = input.checksum;
          p.failureReason = null;
          p.updatedAt = new Date();
          return this.toPhotoRecord(p);
        }),
      claimPhotoForProcessing: async (tenantId, photoId) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const p = this.photos.get(photoId);
          if (
            !p ||
            p.tenantId !== scopedTenantId ||
            (p.status !== "uploaded" && p.status !== "failed")
          ) {
            return false;
          }
          p.status = "processing";
          p.failureReason = null;
          p.updatedAt = new Date();
          return true;
        }),
      markPhotoReady: async (tenantId, photoId, input) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const p = this.photos.get(photoId);
          if (!p || p.tenantId !== scopedTenantId) return null;
          p.status = "ready";
          p.failureReason = null;
          p.width = input.width;
          p.height = input.height;
          p.checksum = input.checksum;
          p.takenAt = input.takenAt;
          p.variants = input.variants.map((v) => ({
            id: randomUUID(),
            photoId,
            kind: v.kind,
            key: v.key,
            width: v.width,
            height: v.height,
            size: v.size,
            mime: v.mime,
          }));
          p.updatedAt = new Date();
          return this.toPhotoRecord(p);
        }),
      markPhotoFailed: async (tenantId, photoId, reason) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const p = this.photos.get(photoId);
          if (!p || p.tenantId !== scopedTenantId) return null;
          p.status = "failed";
          p.failureReason = reason.slice(0, 240);
          p.updatedAt = new Date();
          return this.toPhotoRecord(p);
        }),
      deleteAbandonedPendingPhotos: async (tenantId, galleryId, olderThan) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const removed: Array<{ id: string; originalKey: string }> = [];
          for (const [id, p] of this.photos) {
            if (
              p.tenantId === scopedTenantId &&
              p.galleryId === galleryId &&
              p.status === "pending" &&
              p.createdAt.getTime() < olderThan.getTime()
            ) {
              removed.push({ id, originalKey: p.originalKey });
              this.photos.delete(id);
            }
          }
          return removed;
        }),
      getPublicGalleryBySlug: async (slug): Promise<GalleryAuthRecord | null> => {
        const g = [...this.galleries.values()].find((x) => x.slug === slug);
        if (!g || g.status !== "published") return null;
        if (g.expiresAt && g.expiresAt.getTime() <= Date.now()) return null;
        return {
          id: g.id,
          tenantId: g.tenantId,
          siteId: g.siteId,
          slug: g.slug,
          title: g.title,
          passwordHash: g.passwordHash,
          status: g.status,
          watermarkText: g.watermarkText,
          expiresAt: g.expiresAt,
        };
      },
      listPublicReadyPhotos: async (slug, opts) => {
        const g = [...this.galleries.values()].find((x) => x.slug === slug);
        if (!g || g.status !== "published") return null;
        if (g.expiresAt && g.expiresAt.getTime() <= Date.now()) return null;
        const limit = Math.min(100, Math.max(1, opts?.limit ?? 48));
        const all = [...this.photos.values()]
          .filter((p) => p.galleryId === g.id && p.status === "ready")
          .sort(
            (a, b) =>
              b.createdAt.getTime() - a.createdAt.getTime() ||
              b.id.localeCompare(a.id),
          );
        const startIdx = opts?.cursor
          ? all.findIndex((p) => p.id === opts.cursor) + 1
          : 0;
        const slice = all.slice(startIdx, startIdx + limit + 1);
        const hasMore = slice.length > limit;
        const page = hasMore ? slice.slice(0, limit) : slice;
        return {
          photos: page.map((p) => this.toPhotoRecord(p)),
          nextCursor: hasMore ? page[page.length - 1]!.id : null,
          total: all.length,
        };
      },
      upsertPublicSelections: async (slug, input) => {
        const g = [...this.galleries.values()].find((x) => x.slug === slug);
        if (!g || g.status !== "published") return null;
        if (g.expiresAt && g.expiresAt.getTime() <= Date.now()) return null;
        const submittedAt = input.finalize ? new Date() : null;
        const results: PhotoSelectionRecord[] = [];
        for (const item of input.items) {
          const photo = this.photos.get(item.photoId);
          if (!photo || photo.galleryId !== g.id || photo.status !== "ready") {
            continue;
          }
          const existing = [...this.selections.values()].find(
            (s) =>
              s.galleryId === g.id &&
              s.photoId === item.photoId &&
              s.clientIdentity === input.clientIdentity,
          );
          if (existing) {
            existing.clientName = input.clientName;
            existing.note = item.note ?? null;
            if (submittedAt) existing.submittedAt = submittedAt;
            results.push({
              id: existing.id,
              galleryId: existing.galleryId,
              photoId: existing.photoId,
              filename: photo.filename,
              clientIdentity: existing.clientIdentity,
              clientName: existing.clientName,
              note: existing.note,
              submittedAt: existing.submittedAt
                ? existing.submittedAt.toISOString()
                : null,
              createdAt: existing.createdAt.toISOString(),
            });
          } else {
            const rec: StoredSelection = {
              id: randomUUID(),
              tenantId: g.tenantId,
              galleryId: g.id,
              photoId: item.photoId,
              clientIdentity: input.clientIdentity,
              clientName: input.clientName,
              note: item.note ?? null,
              submittedAt,
              createdAt: new Date(),
            };
            this.selections.set(rec.id, rec);
            results.push({
              id: rec.id,
              galleryId: rec.galleryId,
              photoId: rec.photoId,
              filename: photo.filename,
              clientIdentity: rec.clientIdentity,
              clientName: rec.clientName,
              note: rec.note,
              submittedAt: rec.submittedAt
                ? rec.submittedAt.toISOString()
                : null,
              createdAt: rec.createdAt.toISOString(),
            });
          }
        }
        return results;
      },
      listSelections: async (tenantId, galleryId) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const g = this.galleries.get(galleryId);
          if (!g || g.tenantId !== scopedTenantId) return null;
          return [...this.selections.values()]
            .filter(
              (s) => s.tenantId === scopedTenantId && s.galleryId === galleryId,
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .map((s) => ({
              id: s.id,
              galleryId: s.galleryId,
              photoId: s.photoId,
              filename: this.photos.get(s.photoId)?.filename ?? "unknown",
              clientIdentity: s.clientIdentity,
              clientName: s.clientName,
              note: s.note,
              submittedAt: s.submittedAt ? s.submittedAt.toISOString() : null,
              createdAt: s.createdAt.toISOString(),
            }));
        }),
    };
  }

  private recomputeImportJob(job: StoredImportJob): StoredImportItem[] {
    const items = [...this.importItems.values()]
      .filter((i) => i.tenantId === job.tenantId && i.jobId === job.id)
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      );
    let queuedCount = 0;
    let copyingCount = 0;
    let doneCount = 0;
    let failedCount = 0;
    let needsReauthCount = 0;
    for (const item of items) {
      if (item.status === "queued") queuedCount += 1;
      else if (item.status === "copying") copyingCount += 1;
      else if (item.status === "done") doneCount += 1;
      else if (item.status === "failed") failedCount += 1;
      else if (item.status === "needs_reauth") needsReauthCount += 1;
    }
    const totalCount = items.length;
    let status: ImportJobStatus;
    if (totalCount === 0) status = "completed";
    else if (
      copyingCount > 0 ||
      (queuedCount > 0 &&
        (doneCount > 0 || failedCount > 0 || needsReauthCount > 0))
    ) {
      status = "running";
    } else if (queuedCount === totalCount) {
      status = "queued";
    } else if (needsReauthCount > 0) {
      status = "needs_reauth";
    } else if (failedCount === totalCount) {
      status = "failed";
    } else if (failedCount > 0) {
      status = "partial_failed";
    } else {
      status = "completed";
    }
    const isTerminal =
      status === "completed" ||
      status === "partial_failed" ||
      status === "failed";
    job.status = status;
    job.totalCount = totalCount;
    job.queuedCount = queuedCount;
    job.copyingCount = copyingCount;
    job.doneCount = doneCount;
    job.failedCount = failedCount;
    job.needsReauthCount = needsReauthCount;
    if (!job.startedAt && status !== "queued") {
      job.startedAt = new Date();
    }
    job.completedAt = isTerminal ? job.completedAt ?? new Date() : null;
    job.updatedAt = new Date();
    return items;
  }

  private toImportItemRecord(i: StoredImportItem): ImportItemRecord {
    return {
      id: i.id,
      jobId: i.jobId,
      galleryId: i.galleryId,
      driveFileId: i.driveFileId,
      name: i.name,
      mime: i.mime,
      size: i.size,
      status: i.status,
      attempts: i.attempts,
      error: i.error,
      gcsObject: i.gcsObject,
      photoId: i.photoId,
      createdAt: i.createdAt.toISOString(),
      updatedAt: i.updatedAt.toISOString(),
    };
  }

  private toImportJobSummary(j: StoredImportJob): ImportJobSummary {
    return {
      id: j.id,
      tenantId: j.tenantId,
      galleryId: j.galleryId,
      photographerId: j.photographerId,
      status: j.status,
      totalCount: j.totalCount,
      queuedCount: j.queuedCount,
      copyingCount: j.copyingCount,
      doneCount: j.doneCount,
      failedCount: j.failedCount,
      needsReauthCount: j.needsReauthCount,
      startedAt: j.startedAt ? j.startedAt.toISOString() : null,
      completedAt: j.completedAt ? j.completedAt.toISOString() : null,
      createdAt: j.createdAt.toISOString(),
      updatedAt: j.updatedAt.toISOString(),
    };
  }

  /** Returns an ImportJobRepository view backed by this tenant-isolated store. */
  importJobRepo(): ImportJobRepository {
    return {
      createJob: async (
        tenantId: string,
        galleryId: string,
        photographerId: string,
        items: CreateDriveImportItemInput[],
      ) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const gallery = this.galleries.get(galleryId);
          if (!gallery || gallery.tenantId !== scopedTenantId) return null;

          const existingDriveIds = new Set(
            [...this.importItems.values()]
              .filter(
                (it) =>
                  it.tenantId === scopedTenantId && it.galleryId === galleryId,
              )
              .map((it) => it.driveFileId),
          );

          const now = new Date();
          const job: StoredImportJob = {
            id: randomUUID(),
            tenantId: scopedTenantId,
            galleryId,
            photographerId,
            status: "queued",
            totalCount: 0,
            queuedCount: 0,
            copyingCount: 0,
            doneCount: 0,
            failedCount: 0,
            needsReauthCount: 0,
            startedAt: null,
            completedAt: null,
            createdAt: now,
            updatedAt: now,
          };
          this.importJobs.set(job.id, job);

          const seenInBatch = new Set<string>();
          let insertedCount = 0;
          for (const item of items) {
            if (
              seenInBatch.has(item.driveFileId) ||
              existingDriveIds.has(item.driveFileId)
            ) {
              continue;
            }
            seenInBatch.add(item.driveFileId);
            const itemRec: StoredImportItem = {
              id: randomUUID(),
              tenantId: scopedTenantId,
              jobId: job.id,
              galleryId,
              driveFileId: item.driveFileId,
              name: item.name,
              mime: item.mime,
              size: item.size,
              status: "queued",
              attempts: 0,
              error: null,
              gcsObject: null,
              photoId: null,
              createdAt: new Date(now.getTime() + insertedCount),
              updatedAt: now,
            };
            this.importItems.set(itemRec.id, itemRec);
            insertedCount += 1;
          }

          const persisted = this.recomputeImportJob(job);
          const dedupedCount = items.length - insertedCount;
          return {
            job: {
              ...this.toImportJobSummary(job),
              dedupedCount,
              items: persisted.map((i) => this.toImportItemRecord(i)),
            },
            dedupedCount,
          };
        }),

      listJobsByGallery: async (tenantId, galleryId) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const gallery = this.galleries.get(galleryId);
          if (!gallery || gallery.tenantId !== scopedTenantId) return null;
          return [...this.importJobs.values()]
            .filter(
              (j) =>
                j.tenantId === scopedTenantId && j.galleryId === galleryId,
            )
            .sort(
              (a, b) =>
                b.createdAt.getTime() - a.createdAt.getTime() ||
                b.id.localeCompare(a.id),
            )
            .map((j) => this.toImportJobSummary(j));
        }),

      getJobById: async (tenantId, jobId): Promise<ImportJobDetail | null> =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const job = this.importJobs.get(jobId);
          if (!job || job.tenantId !== scopedTenantId) return null;
          const items = [...this.importItems.values()]
            .filter((i) => i.tenantId === scopedTenantId && i.jobId === jobId)
            .sort(
              (a, b) =>
                a.createdAt.getTime() - b.createdAt.getTime() ||
                a.id.localeCompare(b.id),
            );
          return {
            ...this.toImportJobSummary(job),
            items: items.map((i) => this.toImportItemRecord(i)),
          };
        }),

      retryFailedItems: async (tenantId, jobId) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const job = this.importJobs.get(jobId);
          if (!job || job.tenantId !== scopedTenantId) return null;
          let requeuedCount = 0;
          for (const item of this.importItems.values()) {
            if (
              item.tenantId === scopedTenantId &&
              item.jobId === jobId &&
              item.status === "failed"
            ) {
              item.status = "queued";
              item.error = null;
              item.updatedAt = new Date();
              requeuedCount += 1;
            }
          }
          const items = this.recomputeImportJob(job);
          return {
            job: {
              ...this.toImportJobSummary(job),
              items: items.map((i) => this.toImportItemRecord(i)),
            },
            requeuedCount,
          };
        }),

      updateItemStatus: async (tenantId, itemId, input) =>
        this.runWithTenantContext(tenantId, (scopedTenantId) => {
          const item = this.importItems.get(itemId);
          if (!item || item.tenantId !== scopedTenantId) return null;
          item.status = input.status;
          if (input.attempts !== undefined) item.attempts = input.attempts;
          if (input.error !== undefined) {
            item.error = input.error ? input.error.slice(0, 240) : null;
          }
          if (input.gcsObject !== undefined) item.gcsObject = input.gcsObject;
          if (input.photoId !== undefined) item.photoId = input.photoId;
          item.updatedAt = new Date();
          const job = this.importJobs.get(item.jobId);
          if (job && job.tenantId === scopedTenantId) {
            this.recomputeImportJob(job);
          }
          return this.toImportItemRecord(item);
        }),
    };
  }
}
