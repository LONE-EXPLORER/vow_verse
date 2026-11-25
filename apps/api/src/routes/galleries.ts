import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  CreateGalleryInput,
  GallerySlugSchema,
  MAX_PHOTO_SIZE_BYTES,
  PhotoStatus,
  RequestUploadInput,
  SubmitSelectionsInput,
  UnlockGalleryInput,
  UpdateGalleryInput,
  type PhotoRecord,
} from "@vowverse/contracts";
import {
  BoundedConcurrencyQueue,
  computeSha256Hex,
  detectImageMagicBytes,
  executePhotoJob,
} from "@vowverse/workers";
import type { ApiConfig } from "../config";
import {
  generateUnguessableGallerySlug,
  hashGalleryPassword,
  signGalleryAccessToken,
  verifyGalleryAccessToken,
  verifyGalleryPassword,
} from "../crypto";
import { createRequireAuth } from "../plugins/auth";
import type { RateLimitStore } from "../rate-limit";
import {
  GalleryLimitError,
  SlugConflictError,
  type AuthRepository,
  type GalleryRepository,
} from "../repositories/types";
import {
  buildRawPhotoKey,
  buildVariantPhotoKey,
  sanitizeFilename,
  type MediaStorageAdapter,
} from "../storage";

const SiteIdParam = z.object({ siteId: z.string().uuid() });
const GalleryIdParam = z.object({ galleryId: z.string().uuid() });
const PhotoIdParam = z.object({ photoId: z.string().uuid() });
const PublicGallerySlugParam = z.object({ slug: GallerySlugSchema });

const PaginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().uuid().optional(),
  status: PhotoStatus.optional(),
});

const CleanupPendingBody = z
  .object({
    olderThanMinutes: z.number().min(0).max(43_200).default(120),
  })
  .default({});

const LocalUploadQuery = z.object({
  key: z.string().min(3).max(260),
  exp: z.coerce.number().int(),
  mime: z.string().min(3).max(60),
  maxBytes: z.coerce.number().int().min(1).max(MAX_PHOTO_SIZE_BYTES),
  sig: z.string().min(16).max(128),
});

const LocalMediaQuery = z.object({
  bucket: z.enum(["raw", "public"]),
  key: z.string().min(3).max(260),
  exp: z.coerce.number().int(),
  sig: z.string().min(16).max(128),
});

const WINDOW_MS = 60_000;
const MAX_UPLOAD_REQUESTS_PER_MIN = 120;
const MAX_UNLOCK_ATTEMPTS_PER_IP = 10;
const MAX_UNLOCK_ATTEMPTS_PER_SLUG = 30;
const MAX_PUBLIC_SELECTIONS_PER_MIN = 30;

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function extractGalleryToken(request: FastifyRequest): string | null {
  const header = request.headers["x-gallery-token"];
  if (typeof header === "string" && header.trim().length > 0) {
    return header.trim();
  }
  return null;
}

async function attachVariantUrls(
  photos: PhotoRecord[],
  storage: MediaStorageAdapter,
  ttlSeconds: number,
  options?: { preferWatermarked?: boolean },
): Promise<PhotoRecord[]> {
  return Promise.all(
    photos.map(async (photo) => {
      const variants = await Promise.all(
        photo.variants.map(async (v) => ({
          ...v,
          url: await storage.signReadUrl({
            bucket: "public",
            key: v.key,
            ttlSeconds,
          }),
        })),
      );
      if (options?.preferWatermarked) {
        const hasWatermarked = variants.some((v) => v.kind === "watermarked");
        return {
          ...photo,
          // When a gallery has watermarking enabled, avoid exposing clean full-size `web` to public clients.
          variants: hasWatermarked
            ? variants.filter((v) => v.kind !== "web")
            : variants,
        };
      }
      return { ...photo, variants };
    }),
  );
}

export function registerGalleryRoutes(
  app: FastifyInstance,
  deps: {
    authRepo: AuthRepository;
    galleryRepo: GalleryRepository;
    storage: MediaStorageAdapter;
    config: ApiConfig;
    rateLimitStore: RateLimitStore;
  },
): void {
  const { authRepo, galleryRepo, storage, config, rateLimitStore } = deps;
  const requireAuth = createRequireAuth(authRepo, config);
  const workerQueue = new BoundedConcurrencyQueue(3);

  // Local signed PUT upload / GET media endpoints when STORAGE_PROVIDER=local.
  if (storage.provider === "local") {
    app.register(async (localScope) => {
      const binaryMimes = [
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/heic",
        "image/heif",
        "application/octet-stream",
      ];
      for (const mime of binaryMimes) {
        localScope.addContentTypeParser(
          mime,
          { parseAs: "buffer", bodyLimit: MAX_PHOTO_SIZE_BYTES },
          (_req, body, done) => {
            done(null, body);
          },
        );
      }

      localScope.put("/v1/storage/upload", async (request, reply) => {
        const q = LocalUploadQuery.safeParse(request.query);
        if (!q.success) {
          return reply.code(400).send({ error: "invalid_upload_signature" });
        }
        const ok = storage.verifyLocalToken?.({
          action: "upload",
          bucket: "raw",
          key: q.data.key,
          exp: q.data.exp,
          sig: q.data.sig,
          mime: q.data.mime,
          maxBytes: q.data.maxBytes,
        });
        if (!ok) {
          return reply.code(403).send({ error: "invalid_or_expired_signature" });
        }

        const rawBody = request.body;
        if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
          return reply.code(400).send({ error: "empty_upload_body" });
        }
        if (rawBody.length > q.data.maxBytes || rawBody.length > MAX_PHOTO_SIZE_BYTES) {
          return reply.code(413).send({ error: "payload_too_large" });
        }

        await storage.writeObject("raw", q.data.key, rawBody, q.data.mime);
        return reply.code(200).send({ ok: true, bytes: rawBody.length });
      });

      localScope.get("/v1/storage/media", async (request, reply) => {
        const q = LocalMediaQuery.safeParse(request.query);
        if (!q.success) {
          return reply.code(400).send({ error: "invalid_media_signature" });
        }
        const ok = storage.verifyLocalToken?.({
          action: "read",
          bucket: q.data.bucket,
          key: q.data.key,
          exp: q.data.exp,
          sig: q.data.sig,
        });
        if (!ok) {
          return reply.code(403).send({ error: "invalid_or_expired_signature" });
        }

        const head = await storage.headObject(q.data.bucket, q.data.key);
        if (!head.exists) {
          return reply.code(404).send({ error: "not_found" });
        }
        const bytes = await storage.readObject(q.data.bucket, q.data.key);
        const contentType = q.data.key.endsWith(".webp")
          ? "image/webp"
          : q.data.key.endsWith(".png")
            ? "image/png"
            : "image/jpeg";
        return reply
          .header("content-type", contentType)
          .header("x-content-type-options", "nosniff")
          .header("cache-control", "private, max-age=300")
          .code(200)
          .send(bytes);
      });
    });
  }

  // --- Authenticated Photographer / Couple Gallery Management ---

  app.get(
    "/v1/sites/:siteId/galleries",
    { preHandler: requireAuth },
    async (request, reply) => {
      const params = SiteIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });
      const galleries = await galleryRepo.listBySite(
        request.auth!.tenantId,
        params.data.siteId,
      );
      return reply.code(200).send({ galleries });
    },
  );

  app.post(
    "/v1/sites/:siteId/galleries",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      const params = SiteIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });
      const body = CreateGalleryInput.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: "validation_error",
          issues: body.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        });
      }

      const slug =
        body.data.slug ?? generateUnguessableGallerySlug(body.data.title);
      const passwordHash = body.data.password
        ? hashGalleryPassword(body.data.password)
        : null;
      const expiresAt = body.data.expiresAt ? new Date(body.data.expiresAt) : null;

      try {
        const gallery = await galleryRepo.create(
          auth.tenantId,
          params.data.siteId,
          auth.userId,
          {
            title: body.data.title,
            slug,
            passwordHash,
            status: body.data.status,
            watermarkText: body.data.watermarkText?.trim() || null,
            expiresAt,
          },
        );
        if (!gallery) return reply.code(404).send({ error: "site_not_found" });
        return reply.code(201).send({ gallery });
      } catch (err) {
        if (err instanceof SlugConflictError) {
          return reply.code(409).send({ error: "slug_taken" });
        }
        throw err;
      }
    },
  );

  app.get(
    "/v1/galleries/:galleryId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const params = GalleryIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });
      const gallery = await galleryRepo.getById(
        request.auth!.tenantId,
        params.data.galleryId,
      );
      if (!gallery) return reply.code(404).send({ error: "not_found" });
      return reply.code(200).send({ gallery });
    },
  );

  app.patch(
    "/v1/galleries/:galleryId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      const params = GalleryIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });
      const body = UpdateGalleryInput.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: "validation_error",
          issues: body.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        });
      }

      const passwordHash =
        body.data.password === undefined
          ? undefined
          : body.data.password === null
            ? null
            : hashGalleryPassword(body.data.password);
      const expiresAt =
        body.data.expiresAt === undefined
          ? undefined
          : body.data.expiresAt === null
            ? null
            : new Date(body.data.expiresAt);
      const watermarkText =
        body.data.watermarkText === undefined
          ? undefined
          : body.data.watermarkText === null
            ? null
            : body.data.watermarkText.trim() || null;

      const gallery = await galleryRepo.update(
        auth.tenantId,
        params.data.galleryId,
        {
          title: body.data.title,
          status: body.data.status,
          passwordHash,
          expiresAt,
          watermarkText,
        },
      );
      if (!gallery) return reply.code(404).send({ error: "not_found" });
      return reply.code(200).send({ gallery });
    },
  );

  app.delete(
    "/v1/galleries/:galleryId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      const params = GalleryIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });
      const deleted = await galleryRepo.remove(
        auth.tenantId,
        params.data.galleryId,
      );
      if (!deleted) return reply.code(404).send({ error: "not_found" });
      return reply.code(204).send();
    },
  );

  app.get(
    "/v1/galleries/:galleryId/photos",
    { preHandler: requireAuth },
    async (request, reply) => {
      const params = GalleryIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });
      const q = PaginationQuery.safeParse(request.query);
      if (!q.success) return reply.code(400).send({ error: "validation_error" });

      const page = await galleryRepo.listPhotos(
        request.auth!.tenantId,
        params.data.galleryId,
        q.data,
      );
      if (!page) return reply.code(404).send({ error: "not_found" });

      const photos = await attachVariantUrls(
        page.photos,
        storage,
        config.storage.mediaUrlTtlSeconds,
      );
      return reply.code(200).send({
        photos,
        nextCursor: page.nextCursor,
        total: page.total,
      });
    },
  );

  // Step 2: Presigned Upload API
  app.post(
    "/v1/galleries/:galleryId/uploads",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      if (
        (await rateLimitStore.hit(`gallery-upload:${auth.tenantId}`, WINDOW_MS)) >
        MAX_UPLOAD_REQUESTS_PER_MIN
      ) {
        return reply.code(429).send({ error: "rate_limited" });
      }

      const params = GalleryIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });
      const body = RequestUploadInput.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: "validation_error",
          issues: body.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        });
      }

      const photoId = randomUUID();
      const filename = sanitizeFilename(body.data.filename);
      const originalKey = buildRawPhotoKey({
        tenantId: auth.tenantId,
        galleryId: params.data.galleryId,
        photoId,
        mime: body.data.mime,
      });

      try {
        const photo = await galleryRepo.createPendingPhoto(
          auth.tenantId,
          params.data.galleryId,
          {
            id: photoId,
            filename,
            originalKey,
            size: body.data.size,
            mime: body.data.mime,
            maxPhotos: config.storage.maxPhotosPerGallery,
          },
        );
        if (!photo) return reply.code(404).send({ error: "not_found" });

        const target = await storage.signUploadUrl({
          key: originalKey,
          mime: body.data.mime,
          contentLength: body.data.size,
          ttlSeconds: config.storage.uploadUrlTtlSeconds,
        });

        return reply
          .header("cache-control", "private, no-store")
          .code(201)
          .send({
            photo,
            uploadUrl: target.url,
            uploadMethod: target.method,
            uploadHeaders: target.headers,
            expiresAt: target.expiresAt.toISOString(),
          });
      } catch (err) {
        if (err instanceof GalleryLimitError) {
          return reply.code(409).send({ error: "gallery_photo_limit_reached" });
        }
        throw err;
      }
    },
  );

  // Step 2 + Step 4 + Step 7: Complete upload, verify object & magic bytes, run idempotent worker
  app.post(
    "/v1/uploads/:photoId/complete",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      const params = PhotoIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });

      const jobRec = await galleryRepo.getPhotoForTenant(
        auth.tenantId,
        params.data.photoId,
      );
      if (!jobRec) return reply.code(404).send({ error: "not_found" });

      // Idempotent completion if photo is already ready
      if (jobRec.photo.status === "ready") {
        const [withUrls] = await attachVariantUrls(
          [jobRec.photo],
          storage,
          config.storage.mediaUrlTtlSeconds,
        );
        return reply.code(200).send({ photo: withUrls });
      }

      const head = await storage.headObject("raw", jobRec.photo.originalKey);
      if (!head.exists || head.size <= 0) {
        return reply.code(409).send({ error: "upload_object_missing" });
      }
      if (head.size > MAX_PHOTO_SIZE_BYTES) {
        await storage.deleteObject("raw", jobRec.photo.originalKey);
        await galleryRepo.markPhotoFailed(
          auth.tenantId,
          jobRec.photo.id,
          "Uploaded file exceeds 50 MB limit",
        );
        return reply.code(413).send({ error: "payload_too_large" });
      }

      const rawBytes = await storage.readObject("raw", jobRec.photo.originalKey);
      const detectedMime = detectImageMagicBytes(rawBytes);
      if (!detectedMime) {
        // Delete spoofed/unsafe object immediately and record failure
        await storage.deleteObject("raw", jobRec.photo.originalKey);
        const failed = await galleryRepo.markPhotoFailed(
          auth.tenantId,
          jobRec.photo.id,
          "File signature does not match an allowed image format",
        );
        return reply.code(422).send({
          error: "invalid_image_signature",
          photo: failed,
        });
      }

      const checksum = computeSha256Hex(rawBytes);
      await galleryRepo.markPhotoUploaded(auth.tenantId, jobRec.photo.id, {
        size: rawBytes.length,
        mime: detectedMime,
        checksum,
      });

      // Run idempotent derivative pipeline with bounded concurrency
      await workerQueue.run(() =>
        executePhotoJob({
          photoId: jobRec.photo.id,
          tenantId: auth.tenantId,
          galleryId: jobRec.photo.galleryId,
          originalKey: jobRec.photo.originalKey,
          watermarkText: jobRec.watermarkText,
          currentStatus: "uploaded",
          readRawObject: async () => rawBytes,
          writeVariantObject: async (kind, buffer) => {
            const variantKey = buildVariantPhotoKey({
              tenantId: auth.tenantId,
              galleryId: jobRec.photo.galleryId,
              photoId: jobRec.photo.id,
              kind,
            });
            await storage.writeObject("public", variantKey, buffer, "image/webp");
            return variantKey;
          },
          markProcessing: () =>
            galleryRepo.claimPhotoForProcessing(auth.tenantId, jobRec.photo.id),
          markReady: async (payload) => {
            await galleryRepo.markPhotoReady(auth.tenantId, jobRec.photo.id, payload);
          },
          markFailed: async (reason) => {
            await galleryRepo.markPhotoFailed(auth.tenantId, jobRec.photo.id, reason);
          },
        }),
      );

      const refreshed = await galleryRepo.getPhotoForTenant(
        auth.tenantId,
        jobRec.photo.id,
      );
      if (!refreshed) return reply.code(404).send({ error: "not_found" });

      const [withUrls] = await attachVariantUrls(
        [refreshed.photo],
        storage,
        config.storage.mediaUrlTtlSeconds,
      );
      return reply.code(200).send({ photo: withUrls });
    },
  );

  // Step 7: Cleanup abandoned pending uploads
  app.post(
    "/v1/galleries/:galleryId/cleanup-pending",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      const params = GalleryIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });
      const body = CleanupPendingBody.safeParse(request.body ?? {});
      if (!body.success) return reply.code(400).send({ error: "validation_error" });

      const gallery = await galleryRepo.getById(auth.tenantId, params.data.galleryId);
      if (!gallery) return reply.code(404).send({ error: "not_found" });

      const cutoff = new Date(
        Date.now() - body.data.olderThanMinutes * 60_000,
      );
      const removed = await galleryRepo.deleteAbandonedPendingPhotos(
        auth.tenantId,
        params.data.galleryId,
        cutoff,
      );
      await Promise.all(
        removed.map((item) =>
          storage.deleteObject("raw", item.originalKey).catch(() => {}),
        ),
      );
      return reply.code(200).send({ removedCount: removed.length });
    },
  );

  // Step 6: Photographer Proofing Selections Review & CSV Export
  app.get(
    "/v1/galleries/:galleryId/selections",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      const params = GalleryIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });
      const selections = await galleryRepo.listSelections(
        auth.tenantId,
        params.data.galleryId,
      );
      if (!selections) return reply.code(404).send({ error: "not_found" });
      return reply.code(200).send({ selections });
    },
  );

  app.get(
    "/v1/galleries/:galleryId/selections.csv",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      const params = GalleryIdParam.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "validation_error" });
      const selections = await galleryRepo.listSelections(
        auth.tenantId,
        params.data.galleryId,
      );
      if (!selections) return reply.code(404).send({ error: "not_found" });

      const head = [
        "filename",
        "photo_id",
        "client_identity",
        "client_name",
        "note",
        "submitted_at",
        "created_at",
      ];
      const lines = [head.join(",")].concat(
        selections.map((s) =>
          [
            s.filename,
            s.photoId,
            s.clientIdentity,
            s.clientName,
            s.note,
            s.submittedAt,
            s.createdAt,
          ]
            .map(csvCell)
            .join(","),
        ),
      );
      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition", 'attachment; filename="gallery-selections.csv"')
        .header("cache-control", "private, no-store")
        .send(lines.join("\n"));
    },
  );

  // --- Public Client Gallery Viewing & Proofing ---

  app.get("/v1/public/galleries/:slug", async (request, reply) => {
    const params = PublicGallerySlugParam.safeParse(request.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    const q = PaginationQuery.safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: "validation_error" });

    const gallery = await galleryRepo.getPublicGalleryBySlug(params.data.slug);
    if (!gallery) return reply.code(404).send({ error: "not_found" });

    const requiresPassword = Boolean(gallery.passwordHash);
    let unlocked = !requiresPassword;
    if (requiresPassword) {
      const token = extractGalleryToken(request);
      if (
        token &&
        verifyGalleryAccessToken(token, gallery.id, config.sessionSecret)
      ) {
        unlocked = true;
      }
    }

    reply
      .header("cache-control", "private, no-store")
      .header("x-robots-tag", "noindex, nofollow");

    if (!unlocked) {
      return reply.code(200).send({
        id: gallery.id,
        slug: gallery.slug,
        title: gallery.title,
        expiresAt: gallery.expiresAt ? gallery.expiresAt.toISOString() : null,
        requiresPassword: true,
        unlocked: false,
        totalPhotos: 0,
        nextCursor: null,
        photos: [],
      });
    }

    const page = await galleryRepo.listPublicReadyPhotos(params.data.slug, {
      limit: q.data.limit,
      cursor: q.data.cursor,
    });
    if (!page) return reply.code(404).send({ error: "not_found" });

    const photos = await attachVariantUrls(
      page.photos,
      storage,
      config.storage.mediaUrlTtlSeconds,
      { preferWatermarked: Boolean(gallery.watermarkText) },
    );

    return reply.code(200).send({
      id: gallery.id,
      slug: gallery.slug,
      title: gallery.title,
      expiresAt: gallery.expiresAt ? gallery.expiresAt.toISOString() : null,
      requiresPassword,
      unlocked: true,
      totalPhotos: page.total,
      nextCursor: page.nextCursor,
      photos,
    });
  });

  app.post("/v1/public/galleries/:slug/unlock", async (request, reply) => {
    if (
      (await rateLimitStore.hit(`gal-unlock:ip:${request.ip}`, WINDOW_MS)) >
      MAX_UNLOCK_ATTEMPTS_PER_IP
    ) {
      return reply.code(429).send({ error: "rate_limited" });
    }
    const params = PublicGallerySlugParam.safeParse(request.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    if (
      (await rateLimitStore.hit(
        `gal-unlock:slug:${params.data.slug}`,
        WINDOW_MS,
      )) > MAX_UNLOCK_ATTEMPTS_PER_SLUG
    ) {
      return reply.code(429).send({ error: "rate_limited" });
    }

    const body = UnlockGalleryInput.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "validation_error" });

    const gallery = await galleryRepo.getPublicGalleryBySlug(params.data.slug);
    if (!gallery) return reply.code(404).send({ error: "not_found" });
    if (!gallery.passwordHash) {
      const issued = signGalleryAccessToken(gallery.id, config.sessionSecret);
      return reply.code(200).send({
        token: issued.token,
        expiresAt: issued.expiresAt.toISOString(),
      });
    }

    const valid = verifyGalleryPassword(body.data.password, gallery.passwordHash);
    if (!valid) {
      return reply.code(403).send({ error: "invalid_password" });
    }

    const issued = signGalleryAccessToken(gallery.id, config.sessionSecret);
    return reply
      .header("cache-control", "private, no-store")
      .code(200)
      .send({
        token: issued.token,
        expiresAt: issued.expiresAt.toISOString(),
      });
  });

  app.post("/v1/public/galleries/:slug/selections", async (request, reply) => {
    if (
      (await rateLimitStore.hit(`gal-sel:ip:${request.ip}`, WINDOW_MS)) >
      MAX_PUBLIC_SELECTIONS_PER_MIN
    ) {
      return reply.code(429).send({ error: "rate_limited" });
    }
    const params = PublicGallerySlugParam.safeParse(request.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });

    const gallery = await galleryRepo.getPublicGalleryBySlug(params.data.slug);
    if (!gallery) return reply.code(404).send({ error: "not_found" });

    if (gallery.passwordHash) {
      const token = extractGalleryToken(request);
      if (
        !token ||
        !verifyGalleryAccessToken(token, gallery.id, config.sessionSecret)
      ) {
        return reply.code(403).send({ error: "gallery_locked" });
      }
    }

    const body = SubmitSelectionsInput.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({
        error: "validation_error",
        issues: body.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
    }

    const saved = await galleryRepo.upsertPublicSelections(params.data.slug, {
      clientIdentity: body.data.clientIdentity.toLowerCase(),
      clientName: body.data.clientName ?? null,
      items: body.data.items,
      finalize: body.data.finalize,
    });
    if (!saved) return reply.code(404).send({ error: "not_found" });

    return reply
      .header("cache-control", "private, no-store")
      .code(201)
      .send({ selections: saved, count: saved.length });
  });
}
