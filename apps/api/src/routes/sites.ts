import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CreatePreviewInput } from "@vowverse/contracts";
import { parseSiteDocument } from "@vowverse/template-engine";
import type { ApiConfig } from "../config";
import { createRequireAuth } from "../plugins/auth";
import { signPreviewToken, verifyPreviewToken } from "../preview-jwt";
import type { RateLimitStore } from "../rate-limit";
import {
  SlugConflictError,
  type AuthRepository,
  type SiteRepository,
} from "../repositories/types";

const SiteIdParam = z.object({
  siteId: z.string().uuid(),
});

const PublicSlugParam = z.object({
  slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/),
});

const PreviewQuery = z.object({
  token: z.string().min(20).max(4096).optional(),
});

const PREVIEW_RATE_WINDOW_MS = 60_000;
const PREVIEW_MAX_PER_IP = 60;

export interface SiteRoutesDeps {
  authRepo: AuthRepository;
  siteRepo: SiteRepository;
  config: ApiConfig;
  rateLimitStore: RateLimitStore;
}

function extractDocumentPayload(body: unknown): unknown {
  if (body !== null && typeof body === "object" && "document" in body) {
    return (body as { document: unknown }).document;
  }
  return undefined;
}

export function registerSiteRoutes(
  app: FastifyInstance,
  deps: SiteRoutesDeps,
): void {
  const { authRepo, siteRepo, config, rateLimitStore } = deps;
  const requireAuth = createRequireAuth(authRepo, config);

  app.get(
    "/v1/sites",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      const sites = await siteRepo.listByTenant(auth.tenantId);
      return reply.code(200).send({ sites });
    },
  );

  app.post(
    "/v1/sites",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }

      const parsed = parseSiteDocument(extractDocumentPayload(request.body));
      if (!parsed.ok) {
        return reply.code(400).send({
          error: "validation_error",
          issues: parsed.errors,
        });
      }

      try {
        const site = await siteRepo.create(
          auth.tenantId,
          auth.userId,
          parsed.doc,
        );
        return reply.code(201).send({ site });
      } catch (err) {
        if (err instanceof SlugConflictError) {
          return reply.code(409).send({ error: "slug_already_taken" });
        }
        throw err;
      }
    },
  );

  app.get(
    "/v1/sites/:siteId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      const params = SiteIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "invalid_site_id" });
      }

      const site = await siteRepo.getById(auth.tenantId, params.data.siteId);
      if (!site) {
        return reply.code(404).send({ error: "not_found" });
      }
      return reply.code(200).send({ site });
    },
  );

  app.put(
    "/v1/sites/:siteId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }

      const params = SiteIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "invalid_site_id" });
      }

      const parsed = parseSiteDocument(extractDocumentPayload(request.body));
      if (!parsed.ok) {
        return reply.code(400).send({
          error: "validation_error",
          issues: parsed.errors,
        });
      }

      try {
        const site = await siteRepo.update(
          auth.tenantId,
          params.data.siteId,
          parsed.doc,
        );
        if (!site) {
          return reply.code(404).send({ error: "not_found" });
        }
        return reply.code(200).send({ site });
      } catch (err) {
        if (err instanceof SlugConflictError) {
          return reply.code(409).send({ error: "slug_already_taken" });
        }
        throw err;
      }
    },
  );

  app.delete(
    "/v1/sites/:siteId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role !== "owner") {
        return reply.code(403).send({ error: "forbidden" });
      }

      const params = SiteIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "invalid_site_id" });
      }

      const deleted = await siteRepo.remove(auth.tenantId, params.data.siteId);
      if (!deleted) {
        return reply.code(404).send({ error: "not_found" });
      }
      return reply.code(204).send();
    },
  );

  app.post(
    "/v1/sites/:siteId/publish",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }

      const params = SiteIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "invalid_site_id" });
      }

      const result = await siteRepo.publish(
        auth.tenantId,
        params.data.siteId,
        auth.userId,
      );
      if (!result) {
        return reply.code(404).send({ error: "not_found" });
      }
      return reply.code(200).send(result);
    },
  );

  app.post(
    "/v1/sites/:siteId/preview",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role === "viewer") {
        return reply.code(403).send({ error: "forbidden" });
      }

      if (!config.previewJwt) {
        return reply.code(503).send({ error: "preview_signing_not_configured" });
      }

      const params = SiteIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "invalid_site_id" });
      }

      const bodyInput =
        request.body && typeof request.body === "object" ? request.body : {};
      const parsedBody = CreatePreviewInput.safeParse(bodyInput);
      if (!parsedBody.success) {
        return reply.code(400).send({
          error: "validation_error",
          issues: parsedBody.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        });
      }

      const ttlSeconds = parsedBody.data.ttlSeconds;
      const nowMs = Date.now();
      const expiresAt = new Date(nowMs + ttlSeconds * 1000);

      const snapshot = await siteRepo.createPreview(
        auth.tenantId,
        params.data.siteId,
        auth.userId,
        expiresAt,
      );
      if (!snapshot) {
        return reply.code(404).send({ error: "not_found" });
      }

      const signed = signPreviewToken(
        {
          siteId: snapshot.site.id,
          versionId: snapshot.versionId,
          slug: snapshot.site.slug,
          ttlSeconds,
        },
        config.previewJwt.privateKey,
        nowMs,
      );

      return reply.code(201).send({
        token: signed.token,
        previewPath: `/${snapshot.site.slug}?preview=${encodeURIComponent(signed.token)}`,
        versionId: snapshot.versionId,
        expiresAt: signed.expiresAt.toISOString(),
      });
    },
  );

  app.get("/v1/public/sites/:slug", async (request, reply) => {
    const params = PublicSlugParam.safeParse(request.params);
    if (!params.success) {
      return reply.code(404).send({ error: "not_found" });
    }

    const published = await siteRepo.getPublishedBySlug(params.data.slug);
    if (!published) {
      return reply.code(404).send({ error: "not_found" });
    }
    return reply.code(200).send(published);
  });

  app.get("/v1/public/sites/:slug/preview", async (request, reply) => {
    if (
      (await rateLimitStore.hit(
        `preview:ip:${request.ip}`,
        PREVIEW_RATE_WINDOW_MS,
      )) > PREVIEW_MAX_PER_IP
    ) {
      return reply.code(429).send({ error: "rate_limited" });
    }

    if (!config.previewJwt) {
      return reply.code(404).send({ error: "not_found" });
    }

    const params = PublicSlugParam.safeParse(request.params);
    if (!params.success) {
      return reply.code(404).send({ error: "not_found" });
    }

    const query = PreviewQuery.safeParse(request.query);
    const headerToken =
      typeof request.headers["x-preview-token"] === "string"
        ? request.headers["x-preview-token"].trim()
        : undefined;
    const token = headerToken || (query.success ? query.data.token : undefined);
    if (!token) {
      return reply.code(404).send({ error: "not_found" });
    }

    const verified = verifyPreviewToken(
      token,
      config.previewJwt.publicKey,
      params.data.slug,
    );
    if (!verified) {
      return reply.code(404).send({ error: "not_found" });
    }

    const snapshot = await siteRepo.getPreviewSnapshot(
      verified.siteId,
      verified.versionId,
    );
    if (!snapshot) {
      return reply.code(404).send({ error: "not_found" });
    }

    return reply
      .header("cache-control", "private, no-store")
      .header("x-robots-tag", "noindex, nofollow")
      .code(200)
      .send({
        slug: verified.slug,
        versionId: snapshot.versionId,
        preview: true as const,
        expiresAt: new Date(verified.exp * 1000).toISOString(),
        document: snapshot.document,
      });
  });
}
