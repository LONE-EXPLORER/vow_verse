import type {
  AuthUserSummary,
  CreateDriveImportItemInput,
  GalleryStatus,
  GallerySummary,
  ImportItemRecord,
  ImportItemStatus,
  ImportJobDetail,
  ImportJobSummary,
  PhotoRecord,
  PhotoSelectionInput,
  PhotoSelectionRecord,
  PhotoStatus,
  PhotoVariantKind,
  RsvpInput,
  RsvpRecord,
  SiteDocument,
  SiteSummary,
  PublishedSiteResponse,
  TenantMemberSummary,
  TenantRole,
} from "@vowverse/contracts";

export interface OtpChallengeRecord {
  id: string;
  email: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface SessionRecord {
  sessionId: string;
  userId: string;
  email: string;
  name: string | null;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  role: TenantRole;
  expiresAt: Date;
}

export interface UpsertAccountInput {
  email: string;
  name?: string;
}

export interface OtpMailer {
  sendOtp(email: string, code: string): Promise<void>;
}

export interface AuthRepository {
  createOtpChallenge(input: {
    email: string;
    codeHash: string;
    expiresAt: Date;
  }): Promise<OtpChallengeRecord>;
  findLatestOtpChallenge(email: string): Promise<OtpChallengeRecord | null>;
  /**
   * Atomically claim one verification attempt. Returns false when the
   * challenge is already consumed, expired, or at the attempt cap.
   */
  claimOtpAttempt(input: {
    id: string;
    email: string;
    maxAttempts: number;
  }): Promise<boolean>;
  /** Mark the challenge consumed; false if it was already consumed. */
  consumeOtpChallenge(input: { id: string; email: string }): Promise<boolean>;
  /** Count OTP challenges for an email created at or after `since`. */
  countOtpChallengesSince(email: string, since: Date): Promise<number>;
  findAccountByEmail(email: string): Promise<AuthUserSummary | null>;
  findOrCreateCoupleAccount(input: UpsertAccountInput): Promise<AuthUserSummary>;
  createSession(input: {
    userId: string;
    tenantId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<{ id: string }>;
  findActiveSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  revokeSession(input: { sessionId: string; userId: string }): Promise<void>;
}

export interface PreviewSnapshotRecord {
  siteId: string;
  versionId: string;
  expiresAt: string;
  document: SiteDocument;
}

export interface SiteRepository {
  listByTenant(tenantId: string): Promise<SiteSummary[]>;
  getById(tenantId: string, siteId: string): Promise<SiteSummary | null>;
  create(
    tenantId: string,
    ownerId: string,
    document: SiteDocument,
  ): Promise<SiteSummary>;
  update(
    tenantId: string,
    siteId: string,
    document: SiteDocument,
  ): Promise<SiteSummary | null>;
  remove(tenantId: string, siteId: string): Promise<boolean>;
  publish(
    tenantId: string,
    siteId: string,
    actorUserId: string,
  ): Promise<{ site: SiteSummary; versionId: string } | null>;
  createPreview(
    tenantId: string,
    siteId: string,
    actorUserId: string,
    expiresAt: Date,
  ): Promise<{ site: SiteSummary; versionId: string; expiresAt: string } | null>;
  getPreviewSnapshot(
    siteId: string,
    versionId: string,
  ): Promise<PreviewSnapshotRecord | null>;
  getPublishedBySlug(slug: string): Promise<PublishedSiteResponse | null>;
}

export class SlugConflictError extends Error {
  constructor(slug: string) {
    super(`Slug "${slug}" is already in use`);
    this.name = "SlugConflictError";
  }
}

export class LastOwnerError extends Error {
  constructor() {
    super("Tenant must retain at least one owner");
    this.name = "LastOwnerError";
  }
}

export interface MemberRepository {
  listMembers(tenantId: string): Promise<TenantMemberSummary[]>;
  inviteMember(
    tenantId: string,
    input: { email: string; role: TenantRole; name?: string },
  ): Promise<TenantMemberSummary>;
  updateMemberRole(
    tenantId: string,
    userId: string,
    role: TenantRole,
  ): Promise<TenantMemberSummary | null>;
  removeMember(tenantId: string, userId: string): Promise<boolean>;
}

export class DuplicateRsvpError extends Error {
  constructor() {
    super("An RSVP with this email already exists for this site");
    this.name = "DuplicateRsvpError";
  }
}

export interface RsvpRepository {
  /**
   * Create a new RSVP for a published site.
   * Returns null if the site is unpublished or missing.
   * Throws DuplicateRsvpError if an RSVP with the same normalized email already exists for that site.
   */
  submit(
    slug: string,
    input: RsvpInput,
    editTokenHash: string,
  ): Promise<RsvpRecord | null>;
  /** Fetch a single RSVP by its hashed edit token on a published site. */
  getByEditTokenHash(
    slug: string,
    editTokenHash: string,
  ): Promise<RsvpRecord | null>;
  /**
   * Update an existing RSVP authenticated by its hashed edit token.
   * Returns null if the site is unpublished or the token does not match.
   * Throws DuplicateRsvpError if changing email collides with another RSVP on the same site.
   */
  updateByEditTokenHash(
    slug: string,
    editTokenHash: string,
    input: RsvpInput,
  ): Promise<RsvpRecord | null>;
  listBySite(tenantId: string, siteId: string): Promise<RsvpRecord[]>;
}

export class GalleryLimitError extends Error {
  constructor(limit: number) {
    super(`Gallery photo limit of ${limit} reached`);
    this.name = "GalleryLimitError";
  }
}

export interface GalleryAuthRecord {
  id: string;
  tenantId: string;
  siteId: string;
  slug: string;
  title: string;
  passwordHash: string | null;
  status: GalleryStatus;
  watermarkText: string | null;
  expiresAt: Date | null;
}

export interface PhotoJobRecord {
  photo: PhotoRecord;
  tenantId: string;
  watermarkText: string | null;
}

export interface GalleryRepository {
  listBySite(tenantId: string, siteId: string): Promise<GallerySummary[]>;
  getById(tenantId: string, galleryId: string): Promise<GallerySummary | null>;
  create(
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
  ): Promise<GallerySummary | null>;
  update(
    tenantId: string,
    galleryId: string,
    input: {
      title?: string;
      status?: GalleryStatus;
      passwordHash?: string | null;
      watermarkText?: string | null;
      expiresAt?: Date | null;
    },
  ): Promise<GallerySummary | null>;
  remove(tenantId: string, galleryId: string): Promise<boolean>;

  listPhotos(
    tenantId: string,
    galleryId: string,
    opts?: { limit?: number; cursor?: string; status?: PhotoStatus },
  ): Promise<{ photos: PhotoRecord[]; nextCursor: string | null; total: number } | null>;
  createPendingPhoto(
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
  ): Promise<PhotoRecord | null>;
  getPhotoForTenant(
    tenantId: string,
    photoId: string,
  ): Promise<PhotoJobRecord | null>;
  markPhotoUploaded(
    tenantId: string,
    photoId: string,
    input: { size: number; mime: string; checksum: string },
  ): Promise<PhotoRecord | null>;
  claimPhotoForProcessing(tenantId: string, photoId: string): Promise<boolean>;
  markPhotoReady(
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
  ): Promise<PhotoRecord | null>;
  markPhotoFailed(
    tenantId: string,
    photoId: string,
    reason: string,
  ): Promise<PhotoRecord | null>;
  deleteAbandonedPendingPhotos(
    tenantId: string,
    galleryId: string,
    olderThan: Date,
  ): Promise<Array<{ id: string; originalKey: string }>>;

  getPublicGalleryBySlug(slug: string): Promise<GalleryAuthRecord | null>;
  listPublicReadyPhotos(
    slug: string,
    opts?: { limit?: number; cursor?: string },
  ): Promise<{ photos: PhotoRecord[]; nextCursor: string | null; total: number } | null>;
  upsertPublicSelections(
    slug: string,
    input: {
      clientIdentity: string;
      clientName: string | null;
      items: PhotoSelectionInput[];
      finalize: boolean;
    },
  ): Promise<PhotoSelectionRecord[] | null>;
  listSelections(
    tenantId: string,
    galleryId: string,
  ): Promise<PhotoSelectionRecord[] | null>;
}

export interface CreateImportJobResult {
  job: ImportJobDetail;
  dedupedCount: number;
}

export interface ImportJobRepository {
  createJob(
    tenantId: string,
    galleryId: string,
    photographerId: string,
    items: CreateDriveImportItemInput[],
  ): Promise<CreateImportJobResult | null>;
  listJobsByGallery(
    tenantId: string,
    galleryId: string,
  ): Promise<ImportJobSummary[] | null>;
  getJobById(
    tenantId: string,
    jobId: string,
  ): Promise<ImportJobDetail | null>;
  retryFailedItems(
    tenantId: string,
    jobId: string,
  ): Promise<{ job: ImportJobDetail; requeuedCount: number } | null>;
  updateItemStatus(
    tenantId: string,
    itemId: string,
    input: {
      status: ImportItemStatus;
      attempts?: number;
      error?: string | null;
      gcsObject?: string | null;
      photoId?: string | null;
    },
  ): Promise<ImportItemRecord | null>;
}

