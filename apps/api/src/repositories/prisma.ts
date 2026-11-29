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
  type PublishedSiteResponse,
  type RsvpInput,
  type RsvpRecord,
  type SiteSummary,
  type TenantMemberSummary,
  type TenantRole,
} from "@vowverse/contracts";
import {
  Prisma,
  withAuthContext,
  withPreviewVersion,
  withPublicGallerySlug,
  withPublicRsvpEdit,
  withPublicSlug,
  withTenant,
  type ImportItem,
  type ImportJob,
  type Photo,
  type PhotoVariant,
  type Rsvp,
  type Site,
} from "@vowverse/db";
import { normalizeSlug } from "../crypto";
import {
  DuplicateRsvpError,
  GalleryLimitError,
  LastOwnerError,
  SlugConflictError,
  type AuthRepository,
  type CreateImportJobResult,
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
} from "./types";

function toSiteSummary(row: Site): SiteSummary {
  const parsed = SiteDocument.parse(row.draft);
  return {
    id: row.id,
    tenantId: row.tenantId,
    ownerId: row.ownerId,
    slug: row.slug,
    draft: parsed,
    publishedId: row.publishedId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

export class PrismaAuthRepository implements AuthRepository {
  async createOtpChallenge(input: {
    email: string;
    codeHash: string;
    expiresAt: Date;
  }): Promise<OtpChallengeRecord> {
    return withAuthContext({ email: input.email }, async (tx) => {
      await tx.authOtpChallenge.updateMany({
        where: { email: input.email, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      return tx.authOtpChallenge.create({
        data: {
          email: input.email,
          codeHash: input.codeHash,
          expiresAt: input.expiresAt,
        },
      });
    });
  }

  async findLatestOtpChallenge(email: string): Promise<OtpChallengeRecord | null> {
    return withAuthContext({ email }, (tx) =>
      tx.authOtpChallenge.findFirst({
        where: { email },
        orderBy: { createdAt: "desc" },
      }),
    );
  }

  async claimOtpAttempt(input: {
    id: string;
    email: string;
    maxAttempts: number;
  }): Promise<boolean> {
    const result = await withAuthContext({ email: input.email }, (tx) =>
      tx.authOtpChallenge.updateMany({
        where: {
          id: input.id,
          email: input.email,
          consumedAt: null,
          expiresAt: { gt: new Date() },
          attempts: { lt: input.maxAttempts },
        },
        data: { attempts: { increment: 1 } },
      }),
    );
    return result.count > 0;
  }

  async consumeOtpChallenge(input: { id: string; email: string }): Promise<boolean> {
    const result = await withAuthContext({ email: input.email }, (tx) =>
      tx.authOtpChallenge.updateMany({
        where: { id: input.id, email: input.email, consumedAt: null },
        data: { consumedAt: new Date() },
      }),
    );
    return result.count > 0;
  }

  async countOtpChallengesSince(email: string, since: Date): Promise<number> {
    return withAuthContext({ email }, (tx) =>
      tx.authOtpChallenge.count({
        where: { email, createdAt: { gte: since } },
      }),
    );
  }

  async findAccountByEmail(email: string): Promise<AuthUserSummary | null> {
    const normalized = email.trim().toLowerCase();
    const user = await withAuthContext({ email: normalized }, (tx) =>
      tx.user.findUnique({ where: { email: normalized } }),
    );
    if (!user) return null;

    const membership = await withAuthContext({ userId: user.id }, (tx) =>
      tx.tenantMember.findFirst({
        where: { userId: user.id },
        include: { tenant: true },
        orderBy: { createdAt: "asc" },
      }),
    );
    if (!membership) return null;

    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      tenantId: membership.tenant.id,
      tenantSlug: membership.tenant.slug,
      tenantName: membership.tenant.name,
      role: membership.role,
    };
  }

  async findOrCreateCoupleAccount(
    input: UpsertAccountInput,
  ): Promise<AuthUserSummary> {
    const email = input.email.trim().toLowerCase();

    const user = await withAuthContext({ email }, (tx) =>
      tx.user.upsert({
        where: { email },
        update: input.name ? { name: input.name } : {},
        create: { email, name: input.name ?? null },
      }),
    );

    const existing = await this.findAccountByEmail(email);
    if (existing) return existing;

    // Tenant name/slug are server-derived; never taken from the client.
    const localPart = email.split("@")[0] || "couple";
    const tenantName = `${localPart}'s Wedding`;
    const base = (normalizeSlug(localPart) || "couple").slice(0, 40);

    let lastSlug = base;
    for (let attempt = 0; attempt < 3; attempt++) {
      const tenantId = randomUUID();
      const tenantSlug = `${base}-${randomBytes(3).toString("hex")}`;
      lastSlug = tenantSlug;
      try {
        const created = await withTenant(tenantId, async (tx) => {
          const tenant = await tx.tenant.create({
            data: {
              id: tenantId,
              slug: tenantSlug,
              name: tenantName,
              timezone: "Asia/Kolkata",
              locale: "en",
            },
          });
          const membership = await tx.tenantMember.create({
            data: { tenantId: tenant.id, userId: user.id, role: "owner" },
          });
          return { tenant, membership };
        });

        return {
          userId: user.id,
          email: user.email,
          name: user.name,
          tenantId: created.tenant.id,
          tenantSlug: created.tenant.slug,
          tenantName: created.tenant.name,
          role: created.membership.role,
        };
      } catch (err) {
        if (!isUniqueConstraintError(err)) throw err;
      }
    }
    throw new SlugConflictError(lastSlug);
  }

  async createSession(input: {
    userId: string;
    tenantId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<{ id: string }> {
    return withAuthContext({ userId: input.userId }, (tx) =>
      tx.authSession.create({
        data: {
          userId: input.userId,
          tenantId: input.tenantId,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
        },
        select: { id: true },
      }),
    );
  }

  async findActiveSessionByTokenHash(
    tokenHash: string,
  ): Promise<SessionRecord | null> {
    const session = await withAuthContext({ tokenHash }, (tx) =>
      tx.authSession.findUnique({ where: { tokenHash } }),
    );

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      return null;
    }

    const found = await withAuthContext(
      { userId: session.userId, tenantId: session.tenantId },
      async (tx) => {
        const user = await tx.user.findUnique({ where: { id: session.userId } });
        const membership = await tx.tenantMember.findUnique({
          where: {
            tenantId_userId: {
              tenantId: session.tenantId,
              userId: session.userId,
            },
          },
          include: { tenant: true },
        });
        return { user, membership };
      },
    );

    if (!found.user || !found.membership) return null;

    return {
      sessionId: session.id,
      userId: found.user.id,
      email: found.user.email,
      name: found.user.name,
      tenantId: found.membership.tenant.id,
      tenantSlug: found.membership.tenant.slug,
      tenantName: found.membership.tenant.name,
      role: found.membership.role,
      expiresAt: session.expiresAt,
    };
  }

  async revokeSession(input: { sessionId: string; userId: string }): Promise<void> {
    await withAuthContext({ userId: input.userId }, (tx) =>
      tx.authSession.updateMany({
        where: { id: input.sessionId, userId: input.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    );
  }
}

export class PrismaSiteRepository implements SiteRepository {
  async listByTenant(tenantId: string): Promise<SiteSummary[]> {
    const rows = await withTenant(tenantId, (tx) =>
      tx.site.findMany({
        orderBy: { createdAt: "desc" },
      }),
    );
    return rows.map(toSiteSummary);
  }

  async getById(tenantId: string, siteId: string): Promise<SiteSummary | null> {
    const row = await withTenant(tenantId, (tx) =>
      tx.site.findUnique({
        where: { id: siteId },
      }),
    );
    return row ? toSiteSummary(row) : null;
  }

  async create(
    tenantId: string,
    ownerId: string,
    document: SiteDocument,
  ): Promise<SiteSummary> {
    try {
      const row = await withTenant(tenantId, (tx) =>
        tx.site.create({
          data: {
            tenantId,
            ownerId,
            slug: document.slug,
            draft: document,
          },
        }),
      );
      return toSiteSummary(row);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new SlugConflictError(document.slug);
      }
      throw err;
    }
  }

  async update(
    tenantId: string,
    siteId: string,
    document: SiteDocument,
  ): Promise<SiteSummary | null> {
    try {
      return await withTenant(tenantId, async (tx) => {
        const existing = await tx.site.findUnique({ where: { id: siteId } });
        if (!existing) return null;

        const updated = await tx.site.update({
          where: { id: siteId },
          data: {
            slug: document.slug,
            draft: document,
          },
        });
        return toSiteSummary(updated);
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new SlugConflictError(document.slug);
      }
      throw err;
    }
  }

  async remove(tenantId: string, siteId: string): Promise<boolean> {
    const result = await withTenant(tenantId, (tx) =>
      tx.site.deleteMany({
        where: { id: siteId },
      }),
    );
    return result.count > 0;
  }

  async publish(
    tenantId: string,
    siteId: string,
    actorUserId: string,
  ): Promise<{ site: SiteSummary; versionId: string } | null> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.site.findUnique({ where: { id: siteId } });
      if (!existing) return null;

      const parsedDoc = SiteDocument.parse(existing.draft);
      const version = await tx.siteVersion.create({
        data: {
          tenantId,
          siteId: existing.id,
          kind: "published",
          document: parsedDoc,
          createdBy: actorUserId,
        },
      });

      const updated = await tx.site.update({
        where: { id: existing.id },
        data: { publishedId: version.id },
      });

      return {
        site: toSiteSummary(updated),
        versionId: version.id,
      };
    });
  }

  async createPreview(
    tenantId: string,
    siteId: string,
    actorUserId: string,
    expiresAt: Date,
  ): Promise<{ site: SiteSummary; versionId: string; expiresAt: string } | null> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.site.findUnique({ where: { id: siteId } });
      if (!existing) return null;

      const parsedDoc = SiteDocument.parse(existing.draft);
      const version = await tx.siteVersion.create({
        data: {
          tenantId,
          siteId: existing.id,
          kind: "preview",
          document: parsedDoc,
          createdBy: actorUserId,
          expiresAt,
        },
      });

      return {
        site: toSiteSummary(existing),
        versionId: version.id,
        expiresAt: (version.expiresAt ?? expiresAt).toISOString(),
      };
    });
  }

  async getPreviewSnapshot(
    siteId: string,
    versionId: string,
  ): Promise<PreviewSnapshotRecord | null> {
    return withPreviewVersion(versionId, async (tx) => {
      const version = await tx.siteVersion.findUnique({
        where: { id: versionId },
      });
      if (
        !version ||
        version.kind !== "preview" ||
        version.siteId !== siteId
      ) {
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
        document: SiteDocument.parse(version.document),
      };
    });
  }

  async getPublishedBySlug(slug: string): Promise<PublishedSiteResponse | null> {
    return withPublicSlug(slug, async (tx) => {
      const site = await tx.site.findUnique({
        where: { slug },
        include: { published: true },
      });

      if (!site || !site.published) {
        return null;
      }

      return {
        slug: site.slug,
        versionId: site.published.id,
        publishedAt: site.published.createdAt.toISOString(),
        document: SiteDocument.parse(site.published.document),
      };
    });
  }
}

export class PrismaMemberRepository implements MemberRepository {
  async listMembers(tenantId: string): Promise<TenantMemberSummary[]> {
    return withTenant(tenantId, async (tx) => {
      const rows = await tx.tenantMember.findMany({
        include: { user: true },
        orderBy: { createdAt: "asc" },
      });
      return rows.map((row) => ({
        userId: row.userId,
        email: row.user.email,
        name: row.user.name,
        role: row.role,
        createdAt: row.createdAt.toISOString(),
      }));
    });
  }

  async inviteMember(
    tenantId: string,
    input: { email: string; role: TenantRole; name?: string },
  ): Promise<TenantMemberSummary> {
    const email = input.email.trim().toLowerCase();
    const user = await withAuthContext({ email }, (tx) =>
      tx.user.upsert({
        where: { email },
        update: input.name ? { name: input.name } : {},
        create: { email, name: input.name ?? null },
      }),
    );

    const row = await withTenant(tenantId, (tx) =>
      tx.tenantMember.upsert({
        where: { tenantId_userId: { tenantId, userId: user.id } },
        update: { role: input.role },
        create: { tenantId, userId: user.id, role: input.role },
      }),
    );

    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      role: row.role,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async updateMemberRole(
    tenantId: string,
    userId: string,
    role: TenantRole,
  ): Promise<TenantMemberSummary | null> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.tenantMember.findUnique({
        where: { tenantId_userId: { tenantId, userId } },
        include: { user: true },
      });
      if (!existing) return null;

      if (existing.role === "owner" && role !== "owner") {
        const ownerCount = await tx.tenantMember.count({
          where: { tenantId, role: "owner" },
        });
        if (ownerCount <= 1) {
          throw new LastOwnerError();
        }
      }

      const updated = await tx.tenantMember.update({
        where: { tenantId_userId: { tenantId, userId } },
        data: { role },
      });

      return {
        userId: existing.userId,
        email: existing.user.email,
        name: existing.user.name,
        role: updated.role,
        createdAt: updated.createdAt.toISOString(),
      };
    });
  }

  async removeMember(tenantId: string, userId: string): Promise<boolean> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.tenantMember.findUnique({
        where: { tenantId_userId: { tenantId, userId } },
      });
      if (!existing) return false;

      if (existing.role === "owner") {
        const ownerCount = await tx.tenantMember.count({
          where: { tenantId, role: "owner" },
        });
        if (ownerCount <= 1) {
          throw new LastOwnerError();
        }
      }

      await tx.tenantMember.delete({
        where: { tenantId_userId: { tenantId, userId } },
      });
      return true;
    });
  }
}

function toRsvpRecord(row: Rsvp): RsvpRecord {
  return {
    id: row.id,
    siteId: row.siteId,
    name: row.name,
    email: row.email,
    phone: row.phone,
    attending: row.attending,
    guestCount: row.guestCount,
    message: row.message,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class PrismaRsvpRepository implements RsvpRepository {
  async submit(
    slug: string,
    input: RsvpInput,
    editTokenHash: string,
  ): Promise<RsvpRecord | null> {
    const email = input.email ? input.email.trim().toLowerCase() : null;
    try {
      return await withPublicRsvpEdit(slug, editTokenHash, async (tx) => {
        const site = await tx.site.findUnique({ where: { slug } });
        if (!site || !site.publishedId) return null;
        const row = await tx.rsvp.create({
          data: {
            tenantId: site.tenantId,
            siteId: site.id,
            name: input.name,
            email,
            phone: input.phone ?? null,
            attending: input.attending,
            guestCount: input.guestCount,
            message: input.message ?? null,
            editTokenHash,
          },
        });
        return toRsvpRecord(row);
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new DuplicateRsvpError();
      }
      throw err;
    }
  }

  async getByEditTokenHash(
    slug: string,
    editTokenHash: string,
  ): Promise<RsvpRecord | null> {
    return withPublicRsvpEdit(slug, editTokenHash, async (tx) => {
      const row = await tx.rsvp.findUnique({ where: { editTokenHash } });
      return row ? toRsvpRecord(row) : null;
    });
  }

  async updateByEditTokenHash(
    slug: string,
    editTokenHash: string,
    input: RsvpInput,
  ): Promise<RsvpRecord | null> {
    const email = input.email ? input.email.trim().toLowerCase() : null;
    try {
      return await withPublicRsvpEdit(slug, editTokenHash, async (tx) => {
        const existing = await tx.rsvp.findUnique({ where: { editTokenHash } });
        if (!existing) return null;
        const updated = await tx.rsvp.update({
          where: { id: existing.id },
          data: {
            name: input.name,
            email,
            phone: input.phone ?? null,
            attending: input.attending,
            guestCount: input.guestCount,
            message: input.message ?? null,
          },
        });
        return toRsvpRecord(updated);
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new DuplicateRsvpError();
      }
      throw err;
    }
  }

  async listBySite(tenantId: string, siteId: string): Promise<RsvpRecord[]> {
    return withTenant(tenantId, async (tx) => {
      const rows = await tx.rsvp.findMany({
        where: { siteId },
        orderBy: { createdAt: "desc" },
      });
      return rows.map(toRsvpRecord);
    });
  }
}

function toPhotoRecord(
  row: Photo & { variants?: PhotoVariant[] },
): PhotoRecord {
  return {
    id: row.id,
    galleryId: row.galleryId,
    filename: row.filename,
    originalKey: row.originalKey,
    status: row.status,
    failureReason: row.failureReason,
    width: row.width,
    height: row.height,
    size: row.size,
    mime: row.mime,
    checksum: row.checksum,
    takenAt: row.takenAt ? row.takenAt.toISOString() : null,
    variants: (row.variants ?? []).map((v) => ({
      id: v.id,
      photoId: v.photoId,
      kind: v.kind,
      key: v.key,
      width: v.width,
      height: v.height,
      size: v.size,
      mime: v.mime,
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class PrismaGalleryRepository implements GalleryRepository {
  private async toSummary(
    tx: Prisma.TransactionClient,
    row: {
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
    },
  ): Promise<GallerySummary> {
    const [photoCount, readyCount, failedCount, selectionCount] =
      await Promise.all([
        tx.photo.count({ where: { galleryId: row.id } }),
        tx.photo.count({ where: { galleryId: row.id, status: "ready" } }),
        tx.photo.count({ where: { galleryId: row.id, status: "failed" } }),
        tx.photoSelection.count({ where: { galleryId: row.id } }),
      ]);
    return {
      id: row.id,
      tenantId: row.tenantId,
      siteId: row.siteId,
      ownerId: row.ownerId,
      title: row.title,
      slug: row.slug,
      hasPassword: Boolean(row.passwordHash),
      status: row.status,
      watermarkText: row.watermarkText,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      photoCount,
      readyCount,
      failedCount,
      selectionCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listBySite(tenantId: string, siteId: string): Promise<GallerySummary[]> {
    return withTenant(tenantId, async (tx) => {
      const rows = await tx.gallery.findMany({
        where: { siteId },
        orderBy: { createdAt: "desc" },
      });
      return Promise.all(rows.map((row) => this.toSummary(tx, row)));
    });
  }

  async getById(
    tenantId: string,
    galleryId: string,
  ): Promise<GallerySummary | null> {
    return withTenant(tenantId, async (tx) => {
      const row = await tx.gallery.findUnique({ where: { id: galleryId } });
      return row ? this.toSummary(tx, row) : null;
    });
  }

  async create(
    tenantId: string,
    siteId: string,
    ownerId: string,
    input: {
      title: string;
      slug: string;
      passwordHash: string | null;
      status: GalleryStatus;
      watermarkText: string | null;
      expiresAt: Date | null;
    },
  ): Promise<GallerySummary | null> {
    try {
      return await withTenant(tenantId, async (tx) => {
        const site = await tx.site.findUnique({ where: { id: siteId } });
        if (!site) return null;
        const row = await tx.gallery.create({
          data: {
            tenantId,
            siteId,
            ownerId,
            title: input.title,
            slug: input.slug,
            passwordHash: input.passwordHash,
            status: input.status,
            watermarkText: input.watermarkText,
            expiresAt: input.expiresAt,
          },
        });
        return this.toSummary(tx, row);
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new SlugConflictError(input.slug);
      }
      throw err;
    }
  }

  async update(
    tenantId: string,
    galleryId: string,
    input: {
      title?: string;
      status?: GalleryStatus;
      passwordHash?: string | null;
      watermarkText?: string | null;
      expiresAt?: Date | null;
    },
  ): Promise<GallerySummary | null> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.gallery.findUnique({ where: { id: galleryId } });
      if (!existing) return null;
      const updated = await tx.gallery.update({
        where: { id: galleryId },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.passwordHash !== undefined
            ? { passwordHash: input.passwordHash }
            : {}),
          ...(input.watermarkText !== undefined
            ? { watermarkText: input.watermarkText }
            : {}),
          ...(input.expiresAt !== undefined
            ? { expiresAt: input.expiresAt }
            : {}),
        },
      });
      return this.toSummary(tx, updated);
    });
  }

  async remove(tenantId: string, galleryId: string): Promise<boolean> {
    const res = await withTenant(tenantId, (tx) =>
      tx.gallery.deleteMany({ where: { id: galleryId } }),
    );
    return res.count > 0;
  }

  async listPhotos(
    tenantId: string,
    galleryId: string,
    opts?: { limit?: number; cursor?: string; status?: PhotoStatus },
  ): Promise<{
    photos: PhotoRecord[];
    nextCursor: string | null;
    total: number;
  } | null> {
    const limit = Math.min(100, Math.max(1, opts?.limit ?? 48));
    return withTenant(tenantId, async (tx) => {
      const gallery = await tx.gallery.findUnique({ where: { id: galleryId } });
      if (!gallery) return null;
      const where = {
        galleryId,
        ...(opts?.status ? { status: opts.status } : {}),
      };
      const [total, rows] = await Promise.all([
        tx.photo.count({ where }),
        tx.photo.findMany({
          where,
          include: { variants: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(opts?.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
        }),
      ]);
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      return {
        photos: page.map(toPhotoRecord),
        nextCursor: hasMore ? page[page.length - 1]!.id : null,
        total,
      };
    });
  }

  async createPendingPhoto(
    tenantId: string,
    galleryId: string,
    input: {
      id: string;
      filename: string;
      originalKey: string;
      size: number;
      mime: string;
      maxPhotos: number;
    },
  ): Promise<PhotoRecord | null> {
    return withTenant(tenantId, async (tx) => {
      const gallery = await tx.gallery.findUnique({ where: { id: galleryId } });
      if (!gallery) return null;
      const count = await tx.photo.count({
        where: { galleryId, status: { not: "failed" } },
      });
      if (count >= input.maxPhotos) {
        throw new GalleryLimitError(input.maxPhotos);
      }
      const created = await tx.photo.create({
        data: {
          id: input.id,
          tenantId,
          galleryId,
          filename: input.filename,
          originalKey: input.originalKey,
          status: "pending",
          size: input.size,
          mime: input.mime,
        },
        include: { variants: true },
      });
      return toPhotoRecord(created);
    });
  }

  async getPhotoForTenant(
    tenantId: string,
    photoId: string,
  ): Promise<PhotoJobRecord | null> {
    return withTenant(tenantId, async (tx) => {
      const row = await tx.photo.findUnique({
        where: { id: photoId },
        include: { variants: true, gallery: true },
      });
      if (!row) return null;
      return {
        photo: toPhotoRecord(row),
        tenantId: row.tenantId,
        watermarkText: row.gallery.watermarkText,
      };
    });
  }

  async markPhotoUploaded(
    tenantId: string,
    photoId: string,
    input: { size: number; mime: string; checksum: string },
  ): Promise<PhotoRecord | null> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.photo.findUnique({ where: { id: photoId } });
      if (!existing) return null;
      const updated = await tx.photo.update({
        where: { id: photoId },
        data: {
          status: "uploaded",
          size: input.size,
          mime: input.mime,
          checksum: input.checksum,
          failureReason: null,
        },
        include: { variants: true },
      });
      return toPhotoRecord(updated);
    });
  }

  async claimPhotoForProcessing(
    tenantId: string,
    photoId: string,
  ): Promise<boolean> {
    const res = await withTenant(tenantId, (tx) =>
      tx.photo.updateMany({
        where: {
          id: photoId,
          status: { in: ["uploaded", "failed"] },
        },
        data: { status: "processing", failureReason: null },
      }),
    );
    return res.count > 0;
  }

  async markPhotoReady(
    tenantId: string,
    photoId: string,
    input: {
      width: number;
      height: number;
      checksum: string;
      takenAt: Date | null;
      variants: Array<{
        kind: PhotoVariantKind;
        key: string;
        width: number;
        height: number;
        size: number;
        mime: string;
      }>;
    },
  ): Promise<PhotoRecord | null> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.photo.findUnique({ where: { id: photoId } });
      if (!existing) return null;

      for (const v of input.variants) {
        await tx.photoVariant.upsert({
          where: { photoId_kind: { photoId, kind: v.kind } },
          update: {
            key: v.key,
            width: v.width,
            height: v.height,
            size: v.size,
            mime: v.mime,
          },
          create: {
            tenantId,
            photoId,
            kind: v.kind,
            key: v.key,
            width: v.width,
            height: v.height,
            size: v.size,
            mime: v.mime,
          },
        });
      }

      const updated = await tx.photo.update({
        where: { id: photoId },
        data: {
          status: "ready",
          failureReason: null,
          width: input.width,
          height: input.height,
          checksum: input.checksum,
          takenAt: input.takenAt,
        },
        include: { variants: true },
      });
      return toPhotoRecord(updated);
    });
  }

  async markPhotoFailed(
    tenantId: string,
    photoId: string,
    reason: string,
  ): Promise<PhotoRecord | null> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.photo.findUnique({ where: { id: photoId } });
      if (!existing) return null;
      const updated = await tx.photo.update({
        where: { id: photoId },
        data: { status: "failed", failureReason: reason.slice(0, 240) },
        include: { variants: true },
      });
      return toPhotoRecord(updated);
    });
  }

  async deleteAbandonedPendingPhotos(
    tenantId: string,
    galleryId: string,
    olderThan: Date,
  ): Promise<Array<{ id: string; originalKey: string }>> {
    return withTenant(tenantId, async (tx) => {
      const stale = await tx.photo.findMany({
        where: {
          galleryId,
          status: "pending",
          createdAt: { lt: olderThan },
        },
        select: { id: true, originalKey: true },
      });
      if (stale.length > 0) {
        await tx.photo.deleteMany({
          where: { id: { in: stale.map((s) => s.id) } },
        });
      }
      return stale;
    });
  }

  async getPublicGalleryBySlug(slug: string): Promise<GalleryAuthRecord | null> {
    return withPublicGallerySlug(slug, async (tx) => {
      const row = await tx.gallery.findUnique({ where: { slug } });
      if (!row || row.status !== "published") return null;
      if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null;
      return {
        id: row.id,
        tenantId: row.tenantId,
        siteId: row.siteId,
        slug: row.slug,
        title: row.title,
        passwordHash: row.passwordHash,
        status: row.status,
        watermarkText: row.watermarkText,
        expiresAt: row.expiresAt,
      };
    });
  }

  async listPublicReadyPhotos(
    slug: string,
    opts?: { limit?: number; cursor?: string },
  ): Promise<{
    photos: PhotoRecord[];
    nextCursor: string | null;
    total: number;
  } | null> {
    const limit = Math.min(100, Math.max(1, opts?.limit ?? 48));
    return withPublicGallerySlug(slug, async (tx) => {
      const gallery = await tx.gallery.findUnique({ where: { slug } });
      if (!gallery || gallery.status !== "published") return null;
      if (gallery.expiresAt && gallery.expiresAt.getTime() <= Date.now()) {
        return null;
      }
      const where = { galleryId: gallery.id, status: "ready" as const };
      const [total, rows] = await Promise.all([
        tx.photo.count({ where }),
        tx.photo.findMany({
          where,
          include: { variants: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(opts?.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
        }),
      ]);
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      return {
        photos: page.map(toPhotoRecord),
        nextCursor: hasMore ? page[page.length - 1]!.id : null,
        total,
      };
    });
  }

  async upsertPublicSelections(
    slug: string,
    input: {
      clientIdentity: string;
      clientName: string | null;
      items: PhotoSelectionInput[];
      finalize: boolean;
    },
  ): Promise<PhotoSelectionRecord[] | null> {
    return withPublicGallerySlug(slug, async (tx) => {
      const gallery = await tx.gallery.findUnique({ where: { slug } });
      if (!gallery || gallery.status !== "published") return null;
      if (gallery.expiresAt && gallery.expiresAt.getTime() <= Date.now()) {
        return null;
      }

      const photoIds = [...new Set(input.items.map((i) => i.photoId))];
      const validPhotos = await tx.photo.findMany({
        where: {
          galleryId: gallery.id,
          id: { in: photoIds },
          status: "ready",
        },
        select: { id: true, filename: true },
      });
      const filenameById = new Map(validPhotos.map((p) => [p.id, p.filename]));
      const submittedAt = input.finalize ? new Date() : null;
      const results: PhotoSelectionRecord[] = [];

      for (const item of input.items) {
        const filename = filenameById.get(item.photoId);
        if (!filename) continue;
        const row = await tx.photoSelection.upsert({
          where: {
            galleryId_photoId_clientIdentity: {
              galleryId: gallery.id,
              photoId: item.photoId,
              clientIdentity: input.clientIdentity,
            },
          },
          update: {
            clientName: input.clientName,
            note: item.note ?? null,
            ...(submittedAt ? { submittedAt } : {}),
          },
          create: {
            tenantId: gallery.tenantId,
            galleryId: gallery.id,
            photoId: item.photoId,
            clientIdentity: input.clientIdentity,
            clientName: input.clientName,
            note: item.note ?? null,
            submittedAt,
          },
        });
        results.push({
          id: row.id,
          galleryId: row.galleryId,
          photoId: row.photoId,
          filename,
          clientIdentity: row.clientIdentity,
          clientName: row.clientName,
          note: row.note,
          submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
          createdAt: row.createdAt.toISOString(),
        });
      }

      return results;
    });
  }

  async listSelections(
    tenantId: string,
    galleryId: string,
  ): Promise<PhotoSelectionRecord[] | null> {
    return withTenant(tenantId, async (tx) => {
      const gallery = await tx.gallery.findUnique({ where: { id: galleryId } });
      if (!gallery) return null;
      const rows = await tx.photoSelection.findMany({
        where: { galleryId },
        include: { photo: { select: { filename: true } } },
        orderBy: { createdAt: "desc" },
      });
      return rows.map((row) => ({
        id: row.id,
        galleryId: row.galleryId,
        photoId: row.photoId,
        filename: row.photo.filename,
        clientIdentity: row.clientIdentity,
        clientName: row.clientName,
        note: row.note,
        submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      }));
    });
  }
}

function deriveImportJobCountsAndStatus(
  items: Array<{ status: ImportItemStatus }>,
): {
  status: ImportJobStatus;
  totalCount: number;
  queuedCount: number;
  copyingCount: number;
  doneCount: number;
  failedCount: number;
  needsReauthCount: number;
  isTerminal: boolean;
} {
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
  if (totalCount === 0) {
    status = "completed";
  } else if (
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
    status === "completed" || status === "partial_failed" || status === "failed";
  return {
    status,
    totalCount,
    queuedCount,
    copyingCount,
    doneCount,
    failedCount,
    needsReauthCount,
    isTerminal,
  };
}

function toImportItemRecord(row: ImportItem): ImportItemRecord {
  return {
    id: row.id,
    jobId: row.jobId,
    galleryId: row.galleryId,
    driveFileId: row.driveFileId,
    name: row.name,
    mime: row.mime,
    size: row.size,
    status: row.status,
    attempts: row.attempts,
    error: row.error,
    gcsObject: row.gcsObject,
    photoId: row.photoId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toImportJobSummary(row: ImportJob): ImportJobSummary {
  return {
    id: row.id,
    tenantId: row.tenantId,
    galleryId: row.galleryId,
    photographerId: row.photographerId,
    status: row.status,
    totalCount: row.totalCount,
    queuedCount: row.queuedCount,
    copyingCount: row.copyingCount,
    doneCount: row.doneCount,
    failedCount: row.failedCount,
    needsReauthCount: row.needsReauthCount,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class PrismaImportJobRepository implements ImportJobRepository {
  async createJob(
    tenantId: string,
    galleryId: string,
    photographerId: string,
    items: CreateDriveImportItemInput[],
  ): Promise<CreateImportJobResult | null> {
    // Deduplicate repeated driveFileId values within the incoming request first.
    const uniqueByDriveId = new Map<string, CreateDriveImportItemInput>();
    for (const item of items) {
      if (!uniqueByDriveId.has(item.driveFileId)) {
        uniqueByDriveId.set(item.driveFileId, item);
      }
    }
    const candidateItems = [...uniqueByDriveId.values()];

    return withTenant(tenantId, async (tx) => {
      const gallery = await tx.gallery.findUnique({ where: { id: galleryId } });
      if (!gallery) return null;

      const existing = await tx.importItem.findMany({
        where: {
          galleryId,
          driveFileId: { in: candidateItems.map((i) => i.driveFileId) },
        },
        select: { driveFileId: true },
      });
      const existingDriveIds = new Set(existing.map((e) => e.driveFileId));
      const newItems = candidateItems.filter(
        (i) => !existingDriveIds.has(i.driveFileId),
      );

      const job = await tx.importJob.create({
        data: {
          tenantId,
          galleryId,
          photographerId,
          status: newItems.length === 0 ? "completed" : "queued",
          totalCount: newItems.length,
          queuedCount: newItems.length,
          completedAt: newItems.length === 0 ? new Date() : null,
        },
      });

      if (newItems.length > 0) {
        await tx.importItem.createMany({
          data: newItems.map((item) => ({
            id: randomUUID(),
            tenantId,
            jobId: job.id,
            galleryId,
            driveFileId: item.driveFileId,
            name: item.name,
            mime: item.mime,
            size: item.size,
            status: "queued" as const,
          })),
          skipDuplicates: true,
        });
      }

      const persistedItems = await tx.importItem.findMany({
        where: { jobId: job.id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const counts = deriveImportJobCountsAndStatus(persistedItems);
      const updatedJob = await tx.importJob.update({
        where: { id: job.id },
        data: {
          status: counts.status,
          totalCount: counts.totalCount,
          queuedCount: counts.queuedCount,
          copyingCount: counts.copyingCount,
          doneCount: counts.doneCount,
          failedCount: counts.failedCount,
          needsReauthCount: counts.needsReauthCount,
          completedAt: counts.isTerminal ? new Date() : null,
        },
      });

      const dedupedCount = items.length - persistedItems.length;
      return {
        job: {
          ...toImportJobSummary(updatedJob),
          dedupedCount,
          items: persistedItems.map(toImportItemRecord),
        },
        dedupedCount,
      };
    });
  }

  async listJobsByGallery(
    tenantId: string,
    galleryId: string,
  ): Promise<ImportJobSummary[] | null> {
    return withTenant(tenantId, async (tx) => {
      const gallery = await tx.gallery.findUnique({ where: { id: galleryId } });
      if (!gallery) return null;
      const rows = await tx.importJob.findMany({
        where: { galleryId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      return rows.map(toImportJobSummary);
    });
  }

  async getJobById(
    tenantId: string,
    jobId: string,
  ): Promise<ImportJobDetail | null> {
    return withTenant(tenantId, async (tx) => {
      const row = await tx.importJob.findUnique({
        where: { id: jobId },
        include: {
          items: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
        },
      });
      if (!row) return null;
      return {
        ...toImportJobSummary(row),
        items: row.items.map(toImportItemRecord),
      };
    });
  }

  async retryFailedItems(
    tenantId: string,
    jobId: string,
  ): Promise<{ job: ImportJobDetail; requeuedCount: number } | null> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.importJob.findUnique({ where: { id: jobId } });
      if (!existing) return null;

      const updated = await tx.importItem.updateMany({
        where: { jobId, status: "failed" },
        data: { status: "queued", error: null },
      });

      const items = await tx.importItem.findMany({
        where: { jobId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const counts = deriveImportJobCountsAndStatus(items);
      const job = await tx.importJob.update({
        where: { id: jobId },
        data: {
          status: counts.status,
          totalCount: counts.totalCount,
          queuedCount: counts.queuedCount,
          copyingCount: counts.copyingCount,
          doneCount: counts.doneCount,
          failedCount: counts.failedCount,
          needsReauthCount: counts.needsReauthCount,
          completedAt: counts.isTerminal ? existing.completedAt ?? new Date() : null,
        },
      });

      return {
        job: {
          ...toImportJobSummary(job),
          items: items.map(toImportItemRecord),
        },
        requeuedCount: updated.count,
      };
    });
  }

  async updateItemStatus(
    tenantId: string,
    itemId: string,
    input: {
      status: ImportItemStatus;
      attempts?: number;
      error?: string | null;
      gcsObject?: string | null;
      photoId?: string | null;
    },
  ): Promise<ImportItemRecord | null> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.importItem.findUnique({ where: { id: itemId } });
      if (!existing) return null;

      const updatedItem = await tx.importItem.update({
        where: { id: itemId },
        data: {
          status: input.status,
          ...(input.attempts !== undefined ? { attempts: input.attempts } : {}),
          ...(input.error !== undefined
            ? { error: input.error ? input.error.slice(0, 240) : null }
            : {}),
          ...(input.gcsObject !== undefined ? { gcsObject: input.gcsObject } : {}),
          ...(input.photoId !== undefined ? { photoId: input.photoId } : {}),
        },
      });

      const items = await tx.importItem.findMany({
        where: { jobId: existing.jobId },
        select: { status: true },
      });
      const counts = deriveImportJobCountsAndStatus(items);
      const currentJob = await tx.importJob.findUnique({
        where: { id: existing.jobId },
      });
      if (currentJob) {
        await tx.importJob.update({
          where: { id: existing.jobId },
          data: {
            status: counts.status,
            totalCount: counts.totalCount,
            queuedCount: counts.queuedCount,
            copyingCount: counts.copyingCount,
            doneCount: counts.doneCount,
            failedCount: counts.failedCount,
            needsReauthCount: counts.needsReauthCount,
            startedAt:
              currentJob.startedAt ??
              (counts.status !== "queued" ? new Date() : null),
            completedAt: counts.isTerminal ? new Date() : null,
          },
        });
      }

      return toImportItemRecord(updatedItem);
    });
  }
}
