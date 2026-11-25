import { z } from "zod";

/** Template contract (plan §6). Every site is data validated against this. */

const HttpUrl = z
  .string()
  .url()
  .refine(
    (value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "URL must use http or https" },
  );

export const ThemeId = z.enum([
  "traditional-indian",
  "royal-jaipur",
  "garden-botanical",
  "modern-minimal",
]);
export type ThemeId = z.infer<typeof ThemeId>;

export const TemplateId = z.enum([
  "royal-heritage",
  "editorial-modern",
  "festive-courtyard",
]);
export type TemplateId = z.infer<typeof TemplateId>;

export const SceneId = z.enum([
  "diya-mandap",
  "lotus-pavilion",
  "marigold-arch",
]);
export type SceneId = z.infer<typeof SceneId>;

export const SlugSchema = z
  .string()
  .regex(/^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/, "Use 3-50 lowercase letters, numbers, or hyphens");

export const Person = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().max(60).optional(),
  parents: z.string().trim().max(160).optional(),
  photoUrl: HttpUrl.optional(),
});

export const WeddingEvent = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(80), // e.g. Haldi, Mehendi, Sangeet, Pheras
  startsAt: z.string().datetime({ offset: true }),
  venue: z.string().trim().min(1).max(160),
  mapUrl: HttpUrl.optional(),
  dressCode: z.string().trim().max(120).optional(),
});
export type WeddingEvent = z.infer<typeof WeddingEvent>;

export const Locale = z.enum(["en", "hi"]);
export type Locale = z.infer<typeof Locale>;

export const SectionKind = z.enum(["opening", "couple", "events"]);
export type SectionKind = z.infer<typeof SectionKind>;

export const Section = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("opening"),
    invocation: z.string().max(120).default("॥ श्री गणेशाय नमः ॥"),
    subtitle: z.string().max(160).optional(),
  }),
  z.object({
    kind: z.literal("couple"),
    heading: z.string().max(80).optional(),
    story: z.string().max(1200).optional(),
  }),
  z.object({
    kind: z.literal("events"),
    heading: z.string().max(80).optional(),
    note: z.string().max(300).optional(),
  }),
]);
export type Section = z.infer<typeof Section>;

export const SiteDocument = z.object({
  schemaVersion: z.literal(1),
  slug: SlugSchema,
  template: TemplateId.default("royal-heritage"),
  theme: ThemeId,
  scene: SceneId.optional(),
  locale: Locale.default("en"),
  bride: Person,
  groom: Person,
  hashtag: z.string().max(40).optional(),
  events: z.array(WeddingEvent).min(1).max(12),
  sections: z.array(Section).min(1),
});
export type SiteDocument = z.infer<typeof SiteDocument>;

/** Snapshot kinds (plan §21 Q7 — frozen preview snapshots). */
export const SnapshotKind = z.enum(["preview", "published"]);
export type SnapshotKind = z.infer<typeof SnapshotKind>;

/** Multi-tenant RBAC roles (plan §5.1 / §14.1). */
export const TenantRole = z.enum(["owner", "cohost", "viewer"]);
export type TenantRole = z.infer<typeof TenantRole>;

/** Accepts "editor" as an API alias for "cohost" to match plan terminology. */
export const RoleInput = z
  .enum(["owner", "cohost", "editor", "viewer"])
  .transform((role): TenantRole => (role === "editor" ? "cohost" : role));

/** Auth contracts (email OTP signup/login + httpOnly session cookies). */
export const OtpRequestInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
});
export type OtpRequestInput = z.infer<typeof OtpRequestInput>;

export const OtpVerifyInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  code: z.string().trim().regex(/^\d{6}$/, "OTP code must be 6 digits"),
  name: z.string().trim().min(1).max(120).optional(),
  intent: z.enum(["login", "signup"]).default("signup"),
});
export type OtpVerifyInput = z.infer<typeof OtpVerifyInput>;

export const AuthUserSummary = z.object({
  userId: z.string().uuid(),
  email: z.string().email(),
  name: z.string().nullable(),
  tenantId: z.string().uuid(),
  tenantSlug: z.string(),
  tenantName: z.string(),
  role: TenantRole,
});
export type AuthUserSummary = z.infer<typeof AuthUserSummary>;

/** Site CRUD API contracts. */
export const CreateSiteInput = z.object({
  document: SiteDocument,
});
export type CreateSiteInput = z.infer<typeof CreateSiteInput>;

export const UpdateSiteInput = z.object({
  document: SiteDocument,
});
export type UpdateSiteInput = z.infer<typeof UpdateSiteInput>;

export const SiteSummary = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  ownerId: z.string().uuid(),
  slug: z.string(),
  draft: SiteDocument,
  publishedId: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type SiteSummary = z.infer<typeof SiteSummary>;

export const PublishedSiteResponse = z.object({
  slug: z.string(),
  versionId: z.string().uuid(),
  publishedAt: z.string().datetime(),
  document: SiteDocument,
});
export type PublishedSiteResponse = z.infer<typeof PublishedSiteResponse>;

/** Preview link contracts (plan §9 — frozen snapshot + short-lived JWT <= 24h). */
export const MAX_PREVIEW_TTL_SECONDS = 60 * 60 * 24; // 24 hours

export const CreatePreviewInput = z.object({
  ttlSeconds: z
    .number()
    .int()
    .min(60)
    .max(MAX_PREVIEW_TTL_SECONDS)
    .default(MAX_PREVIEW_TTL_SECONDS),
});
export type CreatePreviewInput = z.infer<typeof CreatePreviewInput>;

export const CreatePreviewResponse = z.object({
  token: z.string(),
  previewPath: z.string(),
  versionId: z.string().uuid(),
  expiresAt: z.string().datetime(),
});
export type CreatePreviewResponse = z.infer<typeof CreatePreviewResponse>;

export const PreviewSiteResponse = z.object({
  slug: z.string(),
  versionId: z.string().uuid(),
  preview: z.literal(true),
  expiresAt: z.string().datetime(),
  document: SiteDocument,
});
export type PreviewSiteResponse = z.infer<typeof PreviewSiteResponse>;

/** Team member & invite contracts (plan §8). */
export const TenantMemberSummary = z.object({
  userId: z.string().uuid(),
  email: z.string().email(),
  name: z.string().nullable(),
  role: TenantRole,
  createdAt: z.string().datetime(),
});
export type TenantMemberSummary = z.infer<typeof TenantMemberSummary>;

export const InviteMemberInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: RoleInput,
  name: z.string().trim().min(1).max(120).optional(),
});
export type InviteMemberInput = z.infer<typeof InviteMemberInput>;

export const UpdateMemberRoleInput = z.object({
  role: RoleInput,
});
export type UpdateMemberRoleInput = z.infer<typeof UpdateMemberRoleInput>;

export const RsvpInput = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  phone: z.string().trim().max(40).optional(),
  attending: z.boolean(),
  guestCount: z.number().int().min(1).max(10).default(1),
  message: z.string().trim().max(1000).optional(),
  /** Optional guest edit token when updating an existing RSVP. */
  editToken: z.string().trim().min(16).max(256).optional(),
  /** Turnstile/hCaptcha response token verified server-side when CAPTCHA is enabled. */
  captchaToken: z.string().trim().min(1).max(4096).optional(),
});
export type RsvpInput = z.infer<typeof RsvpInput>;

export const RsvpRecord = z.object({
  id: z.string().uuid(),
  siteId: z.string().uuid(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  attending: z.boolean(),
  guestCount: z.number().int(),
  message: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type RsvpRecord = z.infer<typeof RsvpRecord>;

export const RsvpSubmitResponse = z.object({
  rsvp: RsvpRecord,
  /** Returned once on initial creation so the guest can revisit and update their RSVP. */
  editToken: z.string().optional(),
  updated: z.boolean().default(false),
});
export type RsvpSubmitResponse = z.infer<typeof RsvpSubmitResponse>;

/** P4 Photographer Galleries, Uploads & Client Proofing contracts. */
export const MAX_PHOTO_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB
export const DEFAULT_MAX_PHOTOS_PER_GALLERY = 500;
export const ALLOWED_PHOTO_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;
export type AllowedPhotoMime = (typeof ALLOWED_PHOTO_MIMES)[number];

export const GallerySlugSchema = z
  .string()
  .regex(
    /^[a-z0-9](?:[a-z0-9-]{4,62}[a-z0-9])$/,
    "Use 6-64 lowercase letters, numbers, or hyphens",
  );

export const GalleryStatus = z.enum(["draft", "published", "archived"]);
export type GalleryStatus = z.infer<typeof GalleryStatus>;

export const PhotoStatus = z.enum([
  "pending",
  "uploaded",
  "processing",
  "ready",
  "failed",
]);
export type PhotoStatus = z.infer<typeof PhotoStatus>;

export const PhotoVariantKind = z.enum(["thumb", "web", "watermarked"]);
export type PhotoVariantKind = z.infer<typeof PhotoVariantKind>;

export const CreateGalleryInput = z.object({
  title: z.string().trim().min(1).max(120),
  slug: GallerySlugSchema.optional(),
  password: z.string().min(4).max(128).optional(),
  status: GalleryStatus.default("published"),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  watermarkText: z.string().trim().max(80).nullable().optional(),
});
export type CreateGalleryInput = z.infer<typeof CreateGalleryInput>;

export const UpdateGalleryInput = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  status: GalleryStatus.optional(),
  password: z.string().min(4).max(128).nullable().optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  watermarkText: z.string().trim().max(80).nullable().optional(),
});
export type UpdateGalleryInput = z.infer<typeof UpdateGalleryInput>;

export const GallerySummary = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  siteId: z.string().uuid(),
  ownerId: z.string().uuid(),
  title: z.string(),
  slug: z.string(),
  hasPassword: z.boolean(),
  status: GalleryStatus,
  watermarkText: z.string().nullable(),
  expiresAt: z.string().datetime().nullable(),
  photoCount: z.number().int().nonnegative(),
  readyCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  selectionCount: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type GallerySummary = z.infer<typeof GallerySummary>;

export const PhotoVariantRecord = z.object({
  id: z.string().uuid(),
  photoId: z.string().uuid(),
  kind: PhotoVariantKind,
  key: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  size: z.number().int().nonnegative(),
  mime: z.string(),
  url: z.string().optional(),
});
export type PhotoVariantRecord = z.infer<typeof PhotoVariantRecord>;

export const PhotoRecord = z.object({
  id: z.string().uuid(),
  galleryId: z.string().uuid(),
  filename: z.string(),
  originalKey: z.string(),
  status: PhotoStatus,
  failureReason: z.string().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  size: z.number().int(),
  mime: z.string(),
  checksum: z.string().nullable(),
  takenAt: z.string().datetime().nullable(),
  variants: z.array(PhotoVariantRecord).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type PhotoRecord = z.infer<typeof PhotoRecord>;

export const RequestUploadInput = z.object({
  filename: z.string().trim().min(1).max(200),
  size: z.number().int().min(1).max(MAX_PHOTO_SIZE_BYTES),
  mime: z.enum(ALLOWED_PHOTO_MIMES),
});
export type RequestUploadInput = z.infer<typeof RequestUploadInput>;

export const RequestUploadResponse = z.object({
  photo: PhotoRecord,
  uploadUrl: z.string().url(),
  uploadMethod: z.enum(["PUT"]),
  uploadHeaders: z.record(z.string()),
  expiresAt: z.string().datetime(),
});
export type RequestUploadResponse = z.infer<typeof RequestUploadResponse>;

export const PhotoSelectionInput = z.object({
  photoId: z.string().uuid(),
  note: z.string().trim().max(500).optional(),
});
export type PhotoSelectionInput = z.infer<typeof PhotoSelectionInput>;

export const SubmitSelectionsInput = z.object({
  clientIdentity: z.string().trim().min(2).max(160),
  clientName: z.string().trim().min(1).max(120).optional(),
  items: z.array(PhotoSelectionInput).min(1).max(500),
  finalize: z.boolean().default(true),
});
export type SubmitSelectionsInput = z.infer<typeof SubmitSelectionsInput>;

export const PhotoSelectionRecord = z.object({
  id: z.string().uuid(),
  galleryId: z.string().uuid(),
  photoId: z.string().uuid(),
  filename: z.string(),
  clientIdentity: z.string(),
  clientName: z.string().nullable(),
  note: z.string().nullable(),
  submittedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type PhotoSelectionRecord = z.infer<typeof PhotoSelectionRecord>;

export const UnlockGalleryInput = z.object({
  password: z.string().min(1).max(128),
});
export type UnlockGalleryInput = z.infer<typeof UnlockGalleryInput>;

export const PublicGalleryResponse = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  expiresAt: z.string().datetime().nullable(),
  requiresPassword: z.boolean(),
  unlocked: z.boolean(),
  totalPhotos: z.number().int().nonnegative(),
  nextCursor: z.string().nullable(),
  photos: z.array(PhotoRecord),
});
export type PublicGalleryResponse = z.infer<typeof PublicGalleryResponse>;

/** P4 Google Drive Import Jobs & Items contracts. */
export const MAX_IMPORT_ITEMS_PER_JOB = 500;

export const ImportJobStatus = z.enum([
  "queued",
  "running",
  "completed",
  "partial_failed",
  "needs_reauth",
  "failed",
]);
export type ImportJobStatus = z.infer<typeof ImportJobStatus>;

export const ImportItemStatus = z.enum([
  "queued",
  "copying",
  "done",
  "failed",
  "needs_reauth",
]);
export type ImportItemStatus = z.infer<typeof ImportItemStatus>;

export const DriveFileIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{8,128}$/, "Invalid Google Drive file ID");

export const CreateDriveImportItemInput = z.object({
  driveFileId: DriveFileIdSchema,
  name: z.string().trim().min(1).max(200),
  mime: z.string().trim().min(1).max(120),
  size: z.number().int().min(0).max(500 * 1024 * 1024).default(0),
});
export type CreateDriveImportItemInput = z.infer<
  typeof CreateDriveImportItemInput
>;

export const CreateDriveImportInput = z.object({
  items: z
    .array(CreateDriveImportItemInput)
    .min(1)
    .max(MAX_IMPORT_ITEMS_PER_JOB),
});
export type CreateDriveImportInput = z.infer<typeof CreateDriveImportInput>;

export const ImportItemRecord = z.object({
  id: z.string().uuid(),
  jobId: z.string().uuid(),
  galleryId: z.string().uuid(),
  driveFileId: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number().int().nonnegative(),
  status: ImportItemStatus,
  attempts: z.number().int().nonnegative(),
  error: z.string().nullable(),
  gcsObject: z.string().nullable(),
  photoId: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ImportItemRecord = z.infer<typeof ImportItemRecord>;

export const ImportJobSummary = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  galleryId: z.string().uuid(),
  photographerId: z.string().uuid(),
  status: ImportJobStatus,
  totalCount: z.number().int().nonnegative(),
  queuedCount: z.number().int().nonnegative(),
  copyingCount: z.number().int().nonnegative(),
  doneCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  needsReauthCount: z.number().int().nonnegative(),
  dedupedCount: z.number().int().nonnegative().optional(),
  startedAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ImportJobSummary = z.infer<typeof ImportJobSummary>;

export const ImportJobDetail = ImportJobSummary.extend({
  items: z.array(ImportItemRecord),
});
export type ImportJobDetail = z.infer<typeof ImportJobDetail>;


