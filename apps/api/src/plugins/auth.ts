import type { FastifyReply, FastifyRequest } from "fastify";
import type { ApiConfig } from "../config";
import { hashSessionToken } from "../crypto";
import type { AuthRepository, SessionRecord } from "../repositories/types";

export const SESSION_COOKIE_NAME = "vv_session";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

declare module "fastify" {
  interface FastifyRequest {
    auth: SessionRecord | null;
  }
}

export function setSessionCookie(
  reply: FastifyReply,
  token: string,
  maxAgeSeconds: number,
): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${Math.floor(maxAgeSeconds)}`,
    "HttpOnly",
    "Secure",
    "SameSite=None",
    "Partitioned",
  ];
  reply.header("Set-Cookie", parts.join("; "));
}

export function clearSessionCookie(reply: FastifyReply): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "HttpOnly",
    "Secure",
    "SameSite=None",
    "Partitioned",
  ];
  reply.header("Set-Cookie", parts.join("; "));
}

function getRequestHostOrigin(request: FastifyRequest): string[] {
  const hostHeader =
    (typeof request.headers["x-forwarded-host"] === "string"
      ? request.headers["x-forwarded-host"].split(",")[0]?.trim()
      : undefined) ?? request.headers.host;

  if (!hostHeader) return [];
  return [`https://${hostHeader}`, `http://${hostHeader}`];
}

export function isCsrfValid(
  request: FastifyRequest,
  allowedOrigins: string[],
): boolean {
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) {
    return true;
  }

  const origin = request.headers.origin;
  if (typeof origin === "string" && origin.length > 0) {
    const normalized = origin.replace(/\/+$/, "");
    const permitted = new Set([
      ...allowedOrigins,
      ...getRequestHostOrigin(request),
    ]);
    return permitted.has(normalized);
  }

  const requestedWith = request.headers["x-requested-with"];
  return typeof requestedWith === "string" && requestedWith.trim().length > 0;
}

export function createRequireAuth(
  authRepo: AuthRepository,
  config: ApiConfig,
) {
  return async function requireAuth(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const rawCookie = request.cookies[SESSION_COOKIE_NAME];
    if (!rawCookie) {
      reply.code(401).send({ error: "unauthorized" });
      return;
    }

    const session = await authRepo.findActiveSessionByTokenHash(
      hashSessionToken(rawCookie),
    );
    if (!session) {
      clearSessionCookie(reply);
      reply.code(401).send({ error: "unauthorized" });
      return;
    }

    if (!isCsrfValid(request, config.allowedOrigins)) {
      reply.code(403).send({ error: "csrf_forbidden" });
      return;
    }

    request.auth = session;
  };
}
