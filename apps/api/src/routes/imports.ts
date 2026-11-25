import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CreateDriveImportInput } from "@vowverse/contracts";
import type { ApiConfig } from "../config";
import { createRequireAuth } from "../plugins/auth";
import type { RateLimitStore } from "../rate-limit";
import type {
  AuthRepository,
  ImportJobRepository,
} from "../repositories/types";
import { sanitizeFilename } from "../storage";

const GalleryIdParam = z.object({ galleryId: z.string().uuid() });
const JobIdParam = z.object({ jobId: z.string().uuid() });

const WINDOW_MS = 60_000;
const MAX_IMPORT_CREATES_PER_MIN = 20;
const MAX_IMPORT_RETRIES_PER_MIN = 30;

export function registerImportRoutes(
  app: FastifyInstance,
  deps: {
    authRepo: AuthRepository;
    importJobRepo: ImportJobRepository;
    config: ApiConfig;
    rateLimitStore: RateLimitStore;
  },
): void {
  const { authRepo, importJobRepo, config, rateLimitStore } = deps;
  const requireAuth = createRequireAuth(authRepo, config);

  app.post(
    "/v1/galleries/:galleryId/imports",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      if (
        (await rateLimitStore.hit(`drive-import:${auth.tenantId}`, WINDOW_MS)) >
        MAX_IMPORT_CREATES_PER_MIN
      ) {
        return reply.code(429).send({ error: "rate_limited" });
      }

      const params = GalleryIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "validation_error" });
      }
      const body = CreateDriveImportInput.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: "validation_error",
          issues: body.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        });
      }

      const sanitizedItems = body.data.items.map((item) => ({
        ...item,
        name: sanitizeFilename(item.name),
      }));

      const result = await importJobRepo.createJob(
        auth.tenantId,
        params.data.galleryId,
        auth.userId,
        sanitizedItems,
      );
      if (!result) {
        return reply.code(404).send({ error: "not_found" });
      }

      return reply
        .header("cache-control", "private, no-store")
        .code(201)
        .send({
          job: result.job,
          dedupedCount: result.dedupedCount,
        });
    },
  );

  app.get(
    "/v1/galleries/:galleryId/imports",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      const params = GalleryIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "validation_error" });
      }

      const jobs = await importJobRepo.listJobsByGallery(
        auth.tenantId,
        params.data.galleryId,
      );
      if (!jobs) {
        return reply.code(404).send({ error: "not_found" });
      }

      return reply
        .header("cache-control", "private, no-store")
        .code(200)
        .send({ jobs });
    },
  );

  app.get(
    "/v1/imports/:jobId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      const params = JobIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "validation_error" });
      }

      const job = await importJobRepo.getJobById(
        auth.tenantId,
        params.data.jobId,
      );
      if (!job) {
        return reply.code(404).send({ error: "not_found" });
      }

      return reply
        .header("cache-control", "private, no-store")
        .code(200)
        .send({ job });
    },
  );

  app.post(
    "/v1/imports/:jobId/retry-failed",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }
      if (
        (await rateLimitStore.hit(
          `drive-import-retry:${auth.tenantId}`,
          WINDOW_MS,
        )) > MAX_IMPORT_RETRIES_PER_MIN
      ) {
        return reply.code(429).send({ error: "rate_limited" });
      }
      const params = JobIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "validation_error" });
      }

      const result = await importJobRepo.retryFailedItems(
        auth.tenantId,
        params.data.jobId,
      );
      if (!result) {
        return reply.code(404).send({ error: "not_found" });
      }

      return reply
        .header("cache-control", "private, no-store")
        .code(200)
        .send({
          job: result.job,
          requeuedCount: result.requeuedCount,
        });
    },
  );
}
