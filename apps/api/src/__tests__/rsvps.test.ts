import test from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app";
import { loadConfig } from "../config";
import { SESSION_COOKIE_NAME } from "../plugins/auth";
import type { OtpMailer } from "../repositories/types";
import { InMemoryRlsStore } from "./memory-rls-store";

const TEST_ORIGIN = "http://localhost:3000";

function makeDoc(slug: string) {
  return {
    schemaVersion: 1,
    slug,
    theme: "traditional-indian",
    locale: "en",
    bride: { firstName: "Ananya", parents: "" },
    groom: { firstName: "Rohan", parents: "" },
    hashtag: "#AnanyaRohan",
    events: [
      {
        id: "wedding",
        name: "Wedding",
        startsAt: "2027-02-13T19:30:00+05:30",
        venue: "Lakeview Mandap, The Leela Palace, Udaipur",
      },
    ],
    sections: [{ kind: "opening" }, { kind: "couple", story: "We met." }, { kind: "events" }],
  };
}

class SpyOtpMailer implements OtpMailer {
  sent = new Map<string, string[]>();
  async sendOtp(email: string, code: string) {
    const l = this.sent.get(email) ?? [];
    l.push(code);
    this.sent.set(email, l);
  }
  latest(email: string) {
    const l = this.sent.get(email) ?? [];
    return l[l.length - 1]!;
  }
}

async function signUp(app: FastifyInstance, mailer: SpyOtpMailer, email: string, name: string) {
  const h = { "x-requested-with": "test" };
  await app.inject({ method: "POST", url: "/v1/auth/otp/request", headers: h, payload: { email } });
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/otp/verify",
    headers: h,
    payload: { email, code: mailer.latest(email), name },
  });
  const raw = ([] as string[])
    .concat(res.headers["set-cookie"] as string | string[])
    .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))!;
  return { cookie: raw.split(";")[0]! };
}

async function withApp(fn: (app: FastifyInstance, mailer: SpyOtpMailer) => Promise<void>) {
  const store = new InMemoryRlsStore();
  const mailer = new SpyOtpMailer();
  const app = await buildApp({
    config: loadConfig({ CORS_ORIGINS: TEST_ORIGIN }),
    authRepo: store,
    siteRepo: store,
    rsvpRepo: store,
    otpMailer: mailer,
  });
  try {
    await fn(app, mailer);
  } finally {
    await app.close();
  }
}

async function createSite(app: FastifyInstance, cookie: string, slug: string, publish: boolean) {
  const res = await app.inject({
    method: "POST",
    url: "/v1/sites",
    headers: { cookie, origin: TEST_ORIGIN },
    payload: { document: makeDoc(slug) },
  });
  assert.equal(res.statusCode, 201);
  const id = res.json().site.id as string;
  if (publish) {
    const p = await app.inject({
      method: "POST",
      url: `/v1/sites/${id}/publish`,
      headers: { cookie, origin: TEST_ORIGIN },
    });
    assert.equal(p.statusCode, 200);
  }
  return id;
}

test("public RSVP flow, isolation, validation and CSV escaping", async () => {
  await withApp(async (app, mailer) => {
    const a = await signUp(app, mailer, "a@example.com", "Ananya");
    const b = await signUp(app, mailer, "b@example.com", "Bela");
    const siteA = await createSite(app, a.cookie, "ananya-rohan", true);
    await createSite(app, a.cookie, "draft-site", false);

    const ok = await app.inject({
      method: "POST",
      url: "/v1/public/sites/ananya-rohan/rsvps",
      payload: { name: "=cmd|calc", attending: true, guestCount: 2 },
    });
    assert.equal(ok.statusCode, 201);

    const unpub = await app.inject({
      method: "POST",
      url: "/v1/public/sites/draft-site/rsvps",
      payload: { name: "X", attending: true },
    });
    assert.equal(unpub.statusCode, 404);

    const unknown = await app.inject({
      method: "POST",
      url: "/v1/public/sites/no-such-site/rsvps",
      payload: { name: "X", attending: true },
    });
    assert.equal(unknown.statusCode, 404);

    const bad = await app.inject({
      method: "POST",
      url: "/v1/public/sites/ananya-rohan/rsvps",
      payload: { attending: true },
    });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.json().error, "validation_error");

    const own = await app.inject({ method: "GET", url: `/v1/sites/${siteA}/rsvps`, headers: { cookie: a.cookie } });
    assert.equal(own.statusCode, 200);
    assert.equal(own.json().rsvps.length, 1);

    const other = await app.inject({ method: "GET", url: `/v1/sites/${siteA}/rsvps`, headers: { cookie: b.cookie } });
    assert.equal(other.statusCode, 200);
    assert.equal(other.json().rsvps.length, 0);

    const anon = await app.inject({ method: "GET", url: `/v1/sites/${siteA}/rsvps` });
    assert.equal(anon.statusCode, 401);

    const csv = await app.inject({ method: "GET", url: `/v1/sites/${siteA}/rsvps.csv`, headers: { cookie: a.cookie } });
    assert.equal(csv.statusCode, 200);
    assert.match(csv.headers["content-type"] as string, /text\/csv/);
    assert.ok(csv.body.includes(`"'=cmd|calc"`));
  });
});

test("RSVP rate limit holds across 2 independent API instances sharing an injected store", async () => {
  const { RedisRateLimitStore } = await import("../rate-limit");
  const sharedCounts = new Map<string, number>();
  const sharedRedis = {
    async incr(k: string) {
      const next = (sharedCounts.get(k) ?? 0) + 1;
      sharedCounts.set(k, next);
      return next;
    },
    async pexpire() {
      return 1;
    },
    async quit() {
      return "OK";
    },
  };

  const store = new InMemoryRlsStore();
  const mailer = new SpyOtpMailer();
  const rateLimitA = new RedisRateLimitStore(sharedRedis);
  const rateLimitB = new RedisRateLimitStore(sharedRedis);

  const appA = await buildApp({
    config: loadConfig({ CORS_ORIGINS: TEST_ORIGIN }),
    authRepo: store,
    siteRepo: store,
    rsvpRepo: store,
    memberRepo: store,
    otpMailer: mailer,
    rateLimitStore: rateLimitA,
  });
  const appB = await buildApp({
    config: loadConfig({ CORS_ORIGINS: TEST_ORIGIN }),
    authRepo: store,
    siteRepo: store,
    rsvpRepo: store,
    memberRepo: store,
    otpMailer: mailer,
    rateLimitStore: rateLimitB,
  });

  try {
    const owner = await signUp(appA, mailer, "shared-rl@example.com", "Owner");
    await createSite(appA, owner.cookie, "shared-limit-site", true);

    // 5 hits on instance A + 5 hits on instance B = 10 allowed total
    for (let i = 0; i < 5; i++) {
      const r1 = await appA.inject({
        method: "POST",
        url: "/v1/public/sites/shared-limit-site/rsvps",
        remoteAddress: "203.0.113.10",
        payload: { name: `Guest A${i}`, attending: true },
      });
      assert.equal(r1.statusCode, 201);

      const r2 = await appB.inject({
        method: "POST",
        url: "/v1/public/sites/shared-limit-site/rsvps",
        remoteAddress: "203.0.113.10",
        payload: { name: `Guest B${i}`, attending: true },
      });
      assert.equal(r2.statusCode, 201);
    }

    // 11th request on either instance is rejected with 429
    const blockedA = await appA.inject({
      method: "POST",
      url: "/v1/public/sites/shared-limit-site/rsvps",
      remoteAddress: "203.0.113.10",
      payload: { name: "Guest OverA", attending: true },
    });
    assert.equal(blockedA.statusCode, 429);

    const blockedB = await appB.inject({
      method: "POST",
      url: "/v1/public/sites/shared-limit-site/rsvps",
      remoteAddress: "203.0.113.10",
      payload: { name: "Guest OverB", attending: true },
    });
    assert.equal(blockedB.statusCode, 429);
  } finally {
    await appA.close();
    await appB.close();
  }
});

test("G6: RSVP duplicate email prevention and token-authenticated edit flow", async () => {
  await withApp(async (app, mailer) => {
    const owner = await signUp(app, mailer, "g6-owner@example.com", "Ananya");
    const siteId = await createSite(app, owner.cookie, "g6-wedding", true);
    await createSite(app, owner.cookie, "g6-other", true);

    // 1. Initial submission returns 201 + single-use visible editToken
    const created = await app.inject({
      method: "POST",
      url: "/v1/public/sites/g6-wedding/rsvps",
      payload: {
        name: "Priya",
        email: "Priya@Example.COM",
        attending: true,
        guestCount: 2,
        message: "Excited!",
      },
    });
    assert.equal(created.statusCode, 201);
    const createdBody = created.json();
    assert.equal(createdBody.updated, false);
    assert.equal(createdBody.rsvp.email, "priya@example.com");
    assert.ok(typeof createdBody.editToken === "string" && createdBody.editToken.length >= 32);

    // 2. Duplicate email on same site without editToken returns 409 conflict
    const dup = await app.inject({
      method: "POST",
      url: "/v1/public/sites/g6-wedding/rsvps",
      payload: {
        name: "Priya Duplicate",
        email: "priya@example.com",
        attending: false,
      },
    });
    assert.equal(dup.statusCode, 409);
    assert.equal(dup.json().error, "duplicate_rsvp");

    // 3. Another guest with a different email succeeds; guests without email never collide
    const guest2 = await app.inject({
      method: "POST",
      url: "/v1/public/sites/g6-wedding/rsvps",
      payload: { name: "Kabir", email: "kabir@example.com", attending: true, guestCount: 1 },
    });
    assert.equal(guest2.statusCode, 201);

    const noEmail1 = await app.inject({
      method: "POST",
      url: "/v1/public/sites/g6-wedding/rsvps",
      payload: { name: "Uncle Raj", attending: true },
    });
    const noEmail2 = await app.inject({
      method: "POST",
      url: "/v1/public/sites/g6-wedding/rsvps",
      payload: { name: "Aunty Meera", attending: true },
    });
    assert.equal(noEmail1.statusCode, 201);
    assert.equal(noEmail2.statusCode, 201);

    // 4. GET /edit requires valid token scoped to exact site slug
    const lookupOk = await app.inject({
      method: "GET",
      url: "/v1/public/sites/g6-wedding/rsvps/edit",
      headers: { "x-rsvp-edit-token": createdBody.editToken },
    });
    assert.equal(lookupOk.statusCode, 200);
    assert.equal(lookupOk.json().rsvp.name, "Priya");
    assert.match(String(lookupOk.headers["cache-control"]), /no-store/);
    assert.match(String(lookupOk.headers["x-robots-tag"]), /noindex/);

    const lookupWrongSlug = await app.inject({
      method: "GET",
      url: "/v1/public/sites/g6-other/rsvps/edit",
      headers: { "x-rsvp-edit-token": createdBody.editToken },
    });
    assert.equal(lookupWrongSlug.statusCode, 404);

    const lookupBadToken = await app.inject({
      method: "GET",
      url: "/v1/public/sites/g6-wedding/rsvps/edit",
      headers: { "x-rsvp-edit-token": "wrong-token-value-1234567890" },
    });
    assert.equal(lookupBadToken.statusCode, 404);

    // 5. PUT /edit updates RSVP and blocks colliding with another guest's email
    const emailCollision = await app.inject({
      method: "PUT",
      url: "/v1/public/sites/g6-wedding/rsvps/edit",
      headers: { "x-rsvp-edit-token": createdBody.editToken },
      payload: {
        name: "Priya",
        email: "kabir@example.com",
        attending: true,
        guestCount: 3,
      },
    });
    assert.equal(emailCollision.statusCode, 409);
    assert.equal(emailCollision.json().error, "duplicate_rsvp");

    const updated = await app.inject({
      method: "PUT",
      url: "/v1/public/sites/g6-wedding/rsvps/edit",
      headers: { "x-rsvp-edit-token": createdBody.editToken },
      payload: {
        name: "Priya Sharma",
        email: "priya@example.com",
        attending: true,
        guestCount: 4,
        message: "Bringing parents too!",
      },
    });
    assert.equal(updated.statusCode, 200);
    assert.equal(updated.json().updated, true);
    assert.equal(updated.json().rsvp.guestCount, 4);
    assert.equal(updated.json().rsvp.name, "Priya Sharma");

    // 6. POST with editToken in body also updates cleanly without duplicating
    const postUpdate = await app.inject({
      method: "POST",
      url: "/v1/public/sites/g6-wedding/rsvps",
      payload: {
        name: "Priya Sharma",
        email: "priya@example.com",
        attending: false,
        guestCount: 1,
        editToken: createdBody.editToken,
      },
    });
    assert.equal(postUpdate.statusCode, 200);
    assert.equal(postUpdate.json().updated, true);
    assert.equal(postUpdate.json().rsvp.attending, false);

    // 7. Dashboard list and CSV never expose editTokenHash or editToken
    const list = await app.inject({
      method: "GET",
      url: `/v1/sites/${siteId}/rsvps`,
      headers: { cookie: owner.cookie },
    });
    assert.equal(list.statusCode, 200);
    const rsvps = list.json().rsvps as Array<Record<string, unknown>>;
    assert.equal(rsvps.length, 4);
    for (const r of rsvps) {
      assert.equal("editTokenHash" in r, false);
      assert.equal("editToken" in r, false);
    }
  });
});

test("G7: server-side CAPTCHA verification guards RSVP create and edit endpoints", async () => {
  const seen: Array<{ token: string | undefined; ip: string | undefined }> = [];
  const store = new InMemoryRlsStore();
  const mailer = new SpyOtpMailer();
  const app = await buildApp({
    config: loadConfig({ CORS_ORIGINS: TEST_ORIGIN }),
    authRepo: store,
    siteRepo: store,
    rsvpRepo: store,
    memberRepo: store,
    otpMailer: mailer,
    captchaVerifier: {
      provider: "turnstile",
      enabled: true,
      async verify(token, remoteIp) {
        seen.push({ token, ip: remoteIp });
        return token === "valid-human-token"
          ? { ok: true }
          : { ok: false, errorCodes: ["invalid-input-response"] };
      },
    },
  });

  try {
    const owner = await signUp(app, mailer, "g7-owner@example.com", "Rohan");
    await createSite(app, owner.cookie, "g7-wedding", true);

    // Missing token -> 400 captcha_required
    const missing = await app.inject({
      method: "POST",
      url: "/v1/public/sites/g7-wedding/rsvps",
      remoteAddress: "198.51.100.7",
      payload: { name: "Bot", attending: true },
    });
    assert.equal(missing.statusCode, 400);
    assert.equal(missing.json().error, "captcha_required");

    // Bad token -> 403 captcha_failed
    const failed = await app.inject({
      method: "POST",
      url: "/v1/public/sites/g7-wedding/rsvps",
      remoteAddress: "198.51.100.7",
      payload: { name: "Bot", attending: true, captchaToken: "spoofed" },
    });
    assert.equal(failed.statusCode, 403);
    assert.equal(failed.json().error, "captcha_failed");

    // Valid token -> 201
    const ok = await app.inject({
      method: "POST",
      url: "/v1/public/sites/g7-wedding/rsvps",
      remoteAddress: "198.51.100.7",
      payload: {
        name: "Verified Guest",
        email: "verified@example.com",
        attending: true,
        captchaToken: "valid-human-token",
      },
    });
    assert.equal(ok.statusCode, 201);
    const { editToken } = ok.json();
    assert.equal(seen[seen.length - 1]?.ip, "198.51.100.7");

    // PUT /edit also enforces CAPTCHA
    const editMissing = await app.inject({
      method: "PUT",
      url: "/v1/public/sites/g7-wedding/rsvps/edit",
      headers: { "x-rsvp-edit-token": editToken },
      payload: { name: "Verified Guest", email: "verified@example.com", attending: false },
    });
    assert.equal(editMissing.statusCode, 400);
    assert.equal(editMissing.json().error, "captcha_required");

    const editOk = await app.inject({
      method: "PUT",
      url: "/v1/public/sites/g7-wedding/rsvps/edit",
      headers: { "x-rsvp-edit-token": editToken },
      payload: {
        name: "Verified Guest",
        email: "verified@example.com",
        attending: false,
        captchaToken: "valid-human-token",
      },
    });
    assert.equal(editOk.statusCode, 200);
  } finally {
    await app.close();
  }
});

test("G1: live Redis 2-instance rate limiter (runs when REDIS_URL is reachable)", async (t) => {
  const redisUrl = process.env.REDIS_URL?.trim();
  if (!redisUrl) {
    if (process.env.CI) {
      assert.fail("REDIS_URL must be set in CI so the live Redis rate-limit test runs");
    }
    t.skip("REDIS_URL not set; skipping live Redis integration test");
    return;
  }

  const { default: Redis } = await import("ioredis");
  const { RedisRateLimitStore } = await import("../rate-limit");
  const { randomUUID } = await import("node:crypto");

  const clientA = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 3_000 });
  const clientB = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 3_000 });
  try {
    await clientA.ping();
  } catch {
    await Promise.allSettled([clientA.quit(), clientB.quit()]);
    if (process.env.CI) {
      assert.fail("Redis not reachable in CI; live Redis test must not be skipped");
    }
    t.skip("Redis not reachable at REDIS_URL; skipping live Redis integration test");
    return;
  }

  const prefix = `vv:test:${randomUUID().slice(0, 8)}:`;
  const storeA = new RedisRateLimitStore(clientA, prefix);
  const storeB = new RedisRateLimitStore(clientB, prefix);
  const key = "rsvp:ip:203.0.113.99";

  try {
    assert.equal(await storeA.hit(key, 30_000), 1);
    assert.equal(await storeB.hit(key, 30_000), 2);
    assert.equal(await storeA.hit(key, 30_000), 3);
    const pttl = await clientA.pttl(`${prefix}${key}`);
    assert.ok(pttl > 0 && pttl <= 30_000, `Expected positive TTL <= 30000ms, got ${pttl}`);
  } finally {
    await clientA.del(`${prefix}${key}`).catch(() => {});
    await Promise.allSettled([storeA.close(), storeB.close()]);
  }
});
