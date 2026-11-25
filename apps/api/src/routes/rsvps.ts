import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { RsvpInput } from "@vowverse/contracts";
import type { CaptchaVerifier } from "../captcha";
import type { ApiConfig } from "../config";
import { generateRsvpEditToken, hashRsvpEditToken } from "../crypto";
import { createRequireAuth } from "../plugins/auth";
import {
  DuplicateRsvpError,
  type AuthRepository,
  type RsvpRepository,
} from "../repositories/types";
import type { RateLimitStore } from "../rate-limit";

const SiteIdParam = z.object({ siteId: z.string().uuid() });
const PublicSlugParam = z.object({
  slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/),
});

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 10;
const MAX_EDIT_LOOKUP_PER_WINDOW = 30;
/** Per-site cap so a botnet of distinct IPs can't flood one couple's RSVP list. */
const MAX_PER_SLUG = 120;

const MIN_EDIT_TOKEN_LEN = 16;
const MAX_EDIT_TOKEN_LEN = 256;

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function extractEditToken(
  request: FastifyRequest,
  bodyToken?: string,
): string | null {
  const headerRaw = request.headers["x-rsvp-edit-token"];
  const candidate =
    typeof headerRaw === "string" && headerRaw.trim().length > 0
      ? headerRaw.trim()
      : bodyToken?.trim();
  if (
    !candidate ||
    candidate.length < MIN_EDIT_TOKEN_LEN ||
    candidate.length > MAX_EDIT_TOKEN_LEN
  ) {
    return null;
  }
  return candidate;
}

export function registerRsvpRoutes(
  app: FastifyInstance,
  deps: {
    authRepo: AuthRepository;
    rsvpRepo: RsvpRepository;
    config: ApiConfig;
    rateLimitStore: RateLimitStore;
    captchaVerifier: CaptchaVerifier;
  },
): void {
  const { authRepo, rsvpRepo, config, rateLimitStore, captchaVerifier } = deps;
  const requireAuth = createRequireAuth(authRepo, config);

  app.post("/v1/public/sites/:slug/rsvps", async (request, reply) => {
    if ((await rateLimitStore.hit(`rsvp:ip:${request.ip}`, WINDOW_MS)) > MAX_PER_WINDOW) {
      return reply.code(429).send({ error: "rate_limited" });
    }
    const params = PublicSlugParam.safeParse(request.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    if ((await rateLimitStore.hit(`rsvp:slug:${params.data.slug}`, WINDOW_MS)) > MAX_PER_SLUG) {
      return reply.code(429).send({ error: "rate_limited" });
    }
    const body = RsvpInput.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({
        error: "validation_error",
        issues: body.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
    }

    if (captchaVerifier.enabled) {
      if (!body.data.captchaToken) {
        return reply.code(400).send({ error: "captcha_required" });
      }
      const verified = await captchaVerifier.verify(
        body.data.captchaToken,
        request.ip,
      );
      if (!verified.ok) {
        return reply.code(403).send({ error: "captcha_failed" });
      }
    }

    const existingToken = extractEditToken(request, body.data.editToken);
    if (existingToken) {
      try {
        const updated = await rsvpRepo.updateByEditTokenHash(
          params.data.slug,
          hashRsvpEditToken(existingToken),
          body.data,
        );
        if (!updated) return reply.code(404).send({ error: "not_found" });
        return reply
          .header("cache-control", "private, no-store")
          .code(200)
          .send({ rsvp: updated, updated: true });
      } catch (err) {
        if (err instanceof DuplicateRsvpError) {
          return reply.code(409).send({ error: "duplicate_rsvp" });
        }
        throw err;
      }
    }

    const editToken = generateRsvpEditToken();
    const editTokenHash = hashRsvpEditToken(editToken);
    try {
      const rec = await rsvpRepo.submit(
        params.data.slug,
        body.data,
        editTokenHash,
      );
      if (!rec) return reply.code(404).send({ error: "not_found" });
      return reply
        .header("cache-control", "private, no-store")
        .code(201)
        .send({ rsvp: rec, editToken, updated: false });
    } catch (err) {
      if (err instanceof DuplicateRsvpError) {
        return reply.code(409).send({ error: "duplicate_rsvp" });
      }
      throw err;
    }
  });

  app.get("/v1/public/sites/:slug/rsvps/edit", async (request, reply) => {
    if (
      (await rateLimitStore.hit(`rsvp-edit:ip:${request.ip}`, WINDOW_MS)) >
      MAX_EDIT_LOOKUP_PER_WINDOW
    ) {
      return reply.code(429).send({ error: "rate_limited" });
    }
    const params = PublicSlugParam.safeParse(request.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });

    const token = extractEditToken(request);
    if (!token) return reply.code(404).send({ error: "not_found" });

    const rec = await rsvpRepo.getByEditTokenHash(
      params.data.slug,
      hashRsvpEditToken(token),
    );
    if (!rec) return reply.code(404).send({ error: "not_found" });

    return reply
      .header("cache-control", "private, no-store")
      .header("x-robots-tag", "noindex, nofollow")
      .code(200)
      .send({ rsvp: rec });
  });

  app.put("/v1/public/sites/:slug/rsvps/edit", async (request, reply) => {
    if ((await rateLimitStore.hit(`rsvp:ip:${request.ip}`, WINDOW_MS)) > MAX_PER_WINDOW) {
      return reply.code(429).send({ error: "rate_limited" });
    }
    const params = PublicSlugParam.safeParse(request.params);
    if (!params.success) return reply.code(404).send({ error: "not_found" });
    if ((await rateLimitStore.hit(`rsvp:slug:${params.data.slug}`, WINDOW_MS)) > MAX_PER_SLUG) {
      return reply.code(429).send({ error: "rate_limited" });
    }

    const body = RsvpInput.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({
        error: "validation_error",
        issues: body.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
    }

    const token = extractEditToken(request, body.data.editToken);
    if (!token) {
      return reply.code(400).send({ error: "edit_token_required" });
    }

    if (captchaVerifier.enabled) {
      if (!body.data.captchaToken) {
        return reply.code(400).send({ error: "captcha_required" });
      }
      const verified = await captchaVerifier.verify(
        body.data.captchaToken,
        request.ip,
      );
      if (!verified.ok) {
        return reply.code(403).send({ error: "captcha_failed" });
      }
    }

    try {
      const updated = await rsvpRepo.updateByEditTokenHash(
        params.data.slug,
        hashRsvpEditToken(token),
        body.data,
      );
      if (!updated) return reply.code(404).send({ error: "not_found" });
      return reply
        .header("cache-control", "private, no-store")
        .code(200)
        .send({ rsvp: updated, updated: true });
    } catch (err) {
      if (err instanceof DuplicateRsvpError) {
        return reply.code(409).send({ error: "duplicate_rsvp" });
      }
      throw err;
    }
  });

  app.get("/v1/sites/:siteId/rsvps", { preHandler: requireAuth }, async (request, reply) => {
    const params = SiteIdParam.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "validation_error" });
    const auth = request.auth!;
    if (auth.role === "viewer") return reply.code(403).send({ error: "forbidden" });
    const rsvps = await rsvpRepo.listBySite(auth.tenantId, params.data.siteId);
    return { rsvps };
  });

  app.get("/v1/sites/:siteId/rsvps.csv", { preHandler: requireAuth }, async (request, reply) => {
    const params = SiteIdParam.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "validation_error" });
    const auth = request.auth!;
    if (auth.role === "viewer") return reply.code(403).send({ error: "forbidden" });
    const rows = await rsvpRepo.listBySite(auth.tenantId, params.data.siteId);
    const head = ["name", "email", "phone", "attending", "guests", "message", "submitted", "updated"];
    const lines = [head.join(",")].concat(
      rows.map((r) =>
        [
          r.name,
          r.email,
          r.phone,
          r.attending ? "yes" : "no",
          r.guestCount,
          r.message,
          r.createdAt,
          r.updatedAt,
        ]
          .map(csvCell)
          .join(","),
      ),
    );
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", 'attachment; filename="rsvps.csv"')
      .send(lines.join("\n"));
  });
}
