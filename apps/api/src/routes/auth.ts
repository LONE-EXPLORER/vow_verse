import type { FastifyInstance } from "fastify";
import { OtpRequestInput, OtpVerifyInput } from "@vowverse/contracts";
import type { ApiConfig } from "../config";
import {
  generateOtpCode,
  generateSessionToken,
  hashOtpCode,
  hashSessionToken,
  verifyOtpCode,
} from "../crypto";
import {
  clearSessionCookie,
  createRequireAuth,
  isCsrfValid,
  setSessionCookie,
} from "../plugins/auth";
import {
  SlugConflictError,
  type AuthRepository,
  type OtpMailer,
} from "../repositories/types";

export interface AuthRoutesDeps {
  authRepo: AuthRepository;
  otpMailer: OtpMailer;
  config: ApiConfig;
}

const RATE_WINDOW_MS = 15 * 60 * 1000;
const EMAIL_RATE_MAX = 5;
const IP_RATE_MAX = 20;

const ipBuckets = new Map<string, { count: number; resetAt: number }>();

function checkIpRateLimit(ip: string): boolean {
  const now = Date.now();
  if (ipBuckets.size > 10000) {
    for (const [k, v] of ipBuckets) if (v.resetAt <= now) ipBuckets.delete(k);
  }
  const b = ipBuckets.get(ip);
  if (!b || b.resetAt <= now) {
    ipBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  b.count += 1;
  return b.count <= IP_RATE_MAX;
}

function validationError(
  issues: { path: PropertyKey[]; message: string }[],
) {
  return {
    error: "validation_error",
    issues: issues.map((i) => ({
      path: i.path.map(String).join("."),
      message: i.message,
    })),
  };
}

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps) {
  const { authRepo, otpMailer, config } = deps;
  const requireAuth = createRequireAuth(authRepo, config);

  app.post("/v1/auth/otp/request", async (request, reply) => {
    if (!isCsrfValid(request, config.allowedOrigins)) {
      return reply.code(403).send({ error: "csrf_forbidden" });
    }
    const parsed = OtpRequestInput.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send(validationError(parsed.error.issues));
    }
    const { email } = parsed.data;
    if (!checkIpRateLimit(request.ip)) {
      return reply.code(429).send({ error: "rate_limited" });
    }
    const recent = await authRepo.countOtpChallengesSince(
      email,
      new Date(Date.now() - RATE_WINDOW_MS),
    );
    if (recent >= EMAIL_RATE_MAX) {
      return reply.code(429).send({ error: "rate_limited" });
    }
    const code = generateOtpCode();
    const codeHash = hashOtpCode(email, code, config.sessionSecret);
    await authRepo.createOtpChallenge({
      email,
      codeHash,
      expiresAt: new Date(Date.now() + config.otpTtlSeconds * 1000),
    });
    await otpMailer.sendOtp(email, code);
    return reply.code(200).send({ ok: true, expiresInSeconds: config.otpTtlSeconds });
  });

  app.post("/v1/auth/otp/verify", async (request, reply) => {
    if (!isCsrfValid(request, config.allowedOrigins)) {
      return reply.code(403).send({ error: "csrf_forbidden" });
    }
    const parsed = OtpVerifyInput.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send(validationError(parsed.error.issues));
    }
    const { email, code, name, intent } = parsed.data;

    const challenge = await authRepo.findLatestOtpChallenge(email);
    if (!challenge || challenge.consumedAt || challenge.expiresAt.getTime() <= Date.now()) {
      return reply.code(401).send({ error: "invalid_or_expired_otp" });
    }
    if (challenge.attempts >= config.otpMaxAttempts) {
      return reply.code(429).send({ error: "otp_attempts_exceeded" });
    }
    const attemptNumber = challenge.attempts + 1;
    const claimed = await authRepo.claimOtpAttempt({
      id: challenge.id,
      email,
      maxAttempts: config.otpMaxAttempts,
    });
    if (!claimed) {
      return reply.code(429).send({ error: "otp_attempts_exceeded" });
    }
    if (!verifyOtpCode(email, code, challenge.codeHash, config.sessionSecret)) {
      if (attemptNumber >= config.otpMaxAttempts) {
        return reply.code(429).send({ error: "otp_attempts_exceeded" });
      }
      return reply.code(401).send({ error: "invalid_or_expired_otp" });
    }

    try {
      const user =
        intent === "login"
          ? await authRepo.findAccountByEmail(email)
          : await authRepo.findOrCreateCoupleAccount({ email, name });
      if (!user) {
        return reply.code(401).send({ error: "account_not_found" });
      }
      const consumed = await authRepo.consumeOtpChallenge({
        id: challenge.id,
        email,
      });
      if (!consumed) {
        return reply.code(401).send({ error: "invalid_or_expired_otp" });
      }
      const rawToken = generateSessionToken();
      await authRepo.createSession({
        userId: user.userId,
        tenantId: user.tenantId,
        tokenHash: hashSessionToken(rawToken),
        expiresAt: new Date(Date.now() + config.sessionTtlSeconds * 1000),
      });
      setSessionCookie(reply, rawToken, config.sessionTtlSeconds);
      return reply.code(200).send({ user });
    } catch (err) {
      if (err instanceof SlugConflictError) {
        return reply.code(409).send({ error: "slug_already_taken" });
      }
      throw err;
    }
  });

  app.get(
    "/v1/auth/me",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth) {
        return reply.code(401).send({ error: "unauthorized" });
      }
      return reply.code(200).send({
        user: {
          userId: auth.userId,
          email: auth.email,
          name: auth.name,
          tenantId: auth.tenantId,
          tenantSlug: auth.tenantSlug,
          tenantName: auth.tenantName,
          role: auth.role,
        },
      });
    },
  );

  app.post(
    "/v1/auth/logout",
    { preHandler: requireAuth },
    async (request, reply) => {
      if (request.auth) {
        await authRepo.revokeSession({
          sessionId: request.auth.sessionId,
          userId: request.auth.userId,
        });
      }
      clearSessionCookie(reply);
      return reply.code(200).send({ ok: true });
    },
  );
}
