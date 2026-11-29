import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { SiteDocument } from "@vowverse/contracts";
import {
  prisma,
  withAuthContext,
  withPreviewVersion,
  withPublicRsvpEdit,
  withTenant,
} from "@vowverse/db";
import { buildApp } from "../app";
import { loadConfig } from "../config";
import { generateRsvpEditToken, hashRsvpEditToken } from "../crypto";
import { SESSION_COOKIE_NAME } from "../plugins/auth";
import type { OtpMailer } from "../repositories/types";
import { InMemoryRlsStore } from "./memory-rls-store";

const TEST_ORIGIN = "http://localhost:3000";

function makeValidSiteDocument(slug: string, bride = "Ananya", groom = "Rohan") {
  return {
    schemaVersion: 1 as const,
    slug,
    theme: "traditional-indian" as const,
    locale: "en" as const,
    bride: { firstName: bride, parents: "D/o Mr. & Mrs. Sharma" },
    groom: { firstName: groom, parents: "S/o Mr. & Mrs. Verma" },
    hashtag: `#${bride}${groom}`,
    events: [
      {
        id: "wedding",
        name: "Wedding",
        startsAt: "2027-02-13T19:30:00+05:30",
        venue: "Lakeview Mandap, The Leela Palace, Udaipur",
      },
    ],
    sections: [
      { kind: "opening" as const },
      { kind: "couple" as const, story: "Celebrating together in Udaipur." },
      { kind: "events" as const },
    ],
  };
}

class SpyOtpMailer implements OtpMailer {
  public readonly sent = new Map<string, string[]>();

  async sendOtp(email: string, code: string): Promise<void> {
    const list = this.sent.get(email) ?? [];
    list.push(code);
    this.sent.set(email, list);
  }

  latest(email: string): string {
    const list = this.sent.get(email);
    assert.ok(list && list.length > 0, `Expected OTP sent to ${email}`);
    return list[list.length - 1]!;
  }
}

function extractSessionCookie(setCookieHeader: string | string[] | undefined): {
  raw: string;
  cookiePair: string;
} {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const raw = list.find((v) => v.startsWith(`${SESSION_COOKIE_NAME}=`));
  assert.ok(raw, `Expected ${SESSION_COOKIE_NAME} Set-Cookie header`);
  const cookiePair = raw.split(";")[0]!;
  return { raw, cookiePair };
}

async function signUpCouple(
  app: FastifyInstance,
  mailer: SpyOtpMailer,
  email: string,
  name: string,
) {
  const reqRes = await app.inject({
    method: "POST",
    url: "/v1/auth/otp/request",
      headers: { "x-requested-with": "test" },
    payload: { email },
  });
  assert.equal(reqRes.statusCode, 200);
  const reqBody = reqRes.json();
  assert.equal(reqBody.ok, true);
  assert.equal("code" in reqBody, false, "OTP must never be returned in HTTP response");

  const code = mailer.latest(email);
  assert.match(code, /^\d{6}$/);

  const verifyRes = await app.inject({
    method: "POST",
    url: "/v1/auth/otp/verify",
      headers: { "x-requested-with": "test" },
    payload: { email, code, name },
  });
  assert.equal(verifyRes.statusCode, 200);

  const { raw, cookiePair } = extractSessionCookie(
    verifyRes.headers["set-cookie"],
  );
  assert.match(raw, /HttpOnly/i);
  assert.match(raw, /Secure/i);
  assert.match(raw, /SameSite=None/i);
  assert.match(raw, /Partitioned/i);

  const { user } = verifyRes.json();
  return { user, cookiePair, raw };
}

test("GET /healthz returns ok", async () => {
  const store = new InMemoryRlsStore();
  const app = await buildApp({
    config: loadConfig({ CORS_ORIGINS: TEST_ORIGIN }),
    authRepo: store,
    siteRepo: store,
    otpMailer: new SpyOtpMailer(),
  });

  try {
    const res = await app.inject({ method: "GET", url: "/healthz" });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { status: "ok" });
  } finally {
    await app.close();
  }
});

test("Email OTP auth: rejects wrong OTP, locks out after max attempts, blocks replay, and revokes on logout", async () => {
  const store = new InMemoryRlsStore();
  const mailer = new SpyOtpMailer();
  const app = await buildApp({
    config: loadConfig({ CORS_ORIGINS: TEST_ORIGIN }),
    authRepo: store,
    siteRepo: store,
    otpMailer: mailer,
  });

  try {
    const email = "ananya@example.com";

    // Unauthenticated requests are rejected
    const unauthMe = await app.inject({ method: "GET", url: "/v1/auth/me" });
    assert.equal(unauthMe.statusCode, 401);

    const unauthSites = await app.inject({ method: "GET", url: "/v1/sites" });
    assert.equal(unauthSites.statusCode, 401);

    // Request OTP
    const reqRes = await app.inject({
      method: "POST",
      url: "/v1/auth/otp/request",
      headers: { "x-requested-with": "test" },
      payload: { email },
    });
    assert.equal(reqRes.statusCode, 200);
    const code = mailer.latest(email);
    const wrongCode = code === "000000" ? "111111" : "000000";

    // 4 wrong attempts -> 401, 5th -> 429 lockout
    for (let i = 0; i < 4; i++) {
      const bad = await app.inject({
        method: "POST",
        url: "/v1/auth/otp/verify",
      headers: { "x-requested-with": "test" },
        payload: { email, code: wrongCode },
      });
      assert.equal(bad.statusCode, 401);
    }
    const locked = await app.inject({
      method: "POST",
      url: "/v1/auth/otp/verify",
      headers: { "x-requested-with": "test" },
      payload: { email, code: wrongCode },
    });
    assert.equal(locked.statusCode, 429);

    // Even valid code fails on locked challenge
    const afterLock = await app.inject({
      method: "POST",
      url: "/v1/auth/otp/verify",
      headers: { "x-requested-with": "test" },
      payload: { email, code },
    });
    assert.equal(afterLock.statusCode, 429);

    // Fresh OTP succeeds and issues httpOnly session cookie
    const { user, cookiePair } = await signUpCouple(app, mailer, email, "Ananya");
    const freshCode = mailer.latest(email);

    // Replay of consumed OTP is rejected
    const replay = await app.inject({
      method: "POST",
      url: "/v1/auth/otp/verify",
      headers: { "x-requested-with": "test" },
      payload: { email, code: freshCode },
    });
    assert.equal(replay.statusCode, 401);

    // Authenticated GET /v1/auth/me returns user and tenant context
    const meRes = await app.inject({
      method: "GET",
      url: "/v1/auth/me",
      headers: { cookie: cookiePair },
    });
    assert.equal(meRes.statusCode, 200);
    assert.equal(meRes.json().user.tenantId, user.tenantId);

    // CSRF guard blocks mutating cookie request from foreign origin
    const badCsrf = await app.inject({
      method: "POST",
      url: "/v1/auth/logout",
      headers: {
        cookie: cookiePair,
        origin: "https://evil.example",
      },
    });
    assert.equal(badCsrf.statusCode, 403);

    // Logout with valid origin revokes session immediately
    const logoutRes = await app.inject({
      method: "POST",
      url: "/v1/auth/logout",
      headers: {
        cookie: cookiePair,
        origin: TEST_ORIGIN,
      },
    });
    assert.equal(logoutRes.statusCode, 200);

    const meAfterLogout = await app.inject({
      method: "GET",
      url: "/v1/auth/me",
      headers: { cookie: cookiePair },
    });
    assert.equal(meAfterLogout.statusCode, 401);
  } finally {
    await app.close();
  }
});

test("Site CRUD validates SiteDocument with Zod and enforces strict cross-tenant isolation", async () => {
  const store = new InMemoryRlsStore();
  const mailer = new SpyOtpMailer();
  const app = await buildApp({
    config: loadConfig({ CORS_ORIGINS: TEST_ORIGIN }),
    authRepo: store,
    siteRepo: store,
    otpMailer: mailer,
  });

  try {
    const coupleA = await signUpCouple(
      app,
      mailer,
      "ananya-rohan@example.com",
      "Ananya & Rohan",
    );
    const coupleB = await signUpCouple(
      app,
      mailer,
      "meera-kabir@example.com",
      "Meera & Kabir",
    );

    assert.notEqual(coupleA.user.tenantId, coupleB.user.tenantId);

    // Invalid SiteDocument is rejected with 400 validation_error
    const invalidRes = await app.inject({
      method: "POST",
      url: "/v1/sites",
      headers: {
        cookie: coupleA.cookiePair,
        origin: TEST_ORIGIN,
      },
      payload: {
        document: {
          schemaVersion: 1,
          slug: "INVALID SLUG!",
          theme: "unknown-theme",
          events: [],
          sections: [],
        },
      },
    });
    assert.equal(invalidRes.statusCode, 400);
    assert.equal(invalidRes.json().error, "validation_error");

    // Couple A creates a valid site
    const docA = makeValidSiteDocument("ananya-weds-rohan", "Ananya", "Rohan");
    const createA = await app.inject({
      method: "POST",
      url: "/v1/sites",
      headers: {
        cookie: coupleA.cookiePair,
        origin: TEST_ORIGIN,
      },
      payload: { document: docA },
    });
    assert.equal(createA.statusCode, 201);
    const siteA = createA.json().site;
    assert.equal(siteA.tenantId, coupleA.user.tenantId);
    assert.equal(siteA.slug, "ananya-weds-rohan");

    // Unpublished site is NOT exposed publicly
    const unpubPublic = await app.inject({
      method: "GET",
      url: "/v1/public/sites/ananya-weds-rohan",
    });
    assert.equal(unpubPublic.statusCode, 404);

    // Couple B cannot list, read, update, publish, or delete Couple A's site
    const listB = await app.inject({
      method: "GET",
      url: "/v1/sites",
      headers: { cookie: coupleB.cookiePair },
    });
    assert.equal(listB.statusCode, 200);
    assert.deepEqual(listB.json().sites, []);

    const getAbyB = await app.inject({
      method: "GET",
      url: `/v1/sites/${siteA.id}`,
      headers: { cookie: coupleB.cookiePair },
    });
    assert.equal(getAbyB.statusCode, 404);

    const updateAbyB = await app.inject({
      method: "PUT",
      url: `/v1/sites/${siteA.id}`,
      headers: {
        cookie: coupleB.cookiePair,
        origin: TEST_ORIGIN,
      },
      payload: {
        document: makeValidSiteDocument("hijacked-slug", "Evil", "Actor"),
      },
    });
    assert.equal(updateAbyB.statusCode, 404);

    const publishAbyB = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteA.id}/publish`,
      headers: {
        cookie: coupleB.cookiePair,
        origin: TEST_ORIGIN,
      },
    });
    assert.equal(publishAbyB.statusCode, 404);

    const deleteAbyB = await app.inject({
      method: "DELETE",
      url: `/v1/sites/${siteA.id}`,
      headers: {
        cookie: coupleB.cookiePair,
        origin: TEST_ORIGIN,
      },
    });
    assert.equal(deleteAbyB.statusCode, 404);

    // Couple A can still read, update, publish, and delete their own site
    const updatedDocA = {
      ...docA,
      hashtag: "#AnRoUdaipur2027",
    };
    const updateA = await app.inject({
      method: "PUT",
      url: `/v1/sites/${siteA.id}`,
      headers: {
        cookie: coupleA.cookiePair,
        origin: TEST_ORIGIN,
      },
      payload: { document: updatedDocA },
    });
    assert.equal(updateA.statusCode, 200);
    assert.equal(updateA.json().site.draft.hashtag, "#AnRoUdaipur2027");

    const publishA = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteA.id}/publish`,
      headers: {
        cookie: coupleA.cookiePair,
        origin: TEST_ORIGIN,
      },
    });
    assert.equal(publishA.statusCode, 200);
    assert.ok(publishA.json().versionId);

    // Published snapshot is publicly readable by slug
    const pubPublic = await app.inject({
      method: "GET",
      url: "/v1/public/sites/ananya-weds-rohan",
    });
    assert.equal(pubPublic.statusCode, 200);
    assert.equal(pubPublic.json().document.hashtag, "#AnRoUdaipur2027");

    // Verify app.tenant_id context was applied for both tenants
    assert.ok(store.tenantContextLog.includes(coupleA.user.tenantId));
    assert.ok(store.tenantContextLog.includes(coupleB.user.tenantId));

    // Couple A deletes their site
    const deleteA = await app.inject({
      method: "DELETE",
      url: `/v1/sites/${siteA.id}`,
      headers: {
        cookie: coupleA.cookiePair,
        origin: TEST_ORIGIN,
      },
    });
    assert.equal(deleteA.statusCode, 204);
  } finally {
    await app.close();
  }
});

test("session cookie keeps Secure/SameSite=None/Partitioned over plain http and logout clears it", async () => {
  const store = new InMemoryRlsStore();
  const mailer = new SpyOtpMailer();
  const app = await buildApp({
    config: loadConfig({ CORS_ORIGINS: TEST_ORIGIN }),
    authRepo: store,
    siteRepo: store,
    otpMailer: mailer,
  });
  try {
    const { cookiePair, raw } = await signUpCouple(app, mailer, "cookie@example.com", "Cookie Couple");
    assert.match(raw, /Path=\//);
    assert.match(raw, /Max-Age=604800/);

    const res = await app.inject({
      method: "POST",
      url: "/v1/auth/logout",
      headers: { cookie: cookiePair, "x-requested-with": "test" },
    });
    assert.equal(res.statusCode, 200);
    const { raw: cleared } = extractSessionCookie(res.headers["set-cookie"]);
    assert.match(cleared, /Max-Age=0/);
    assert.match(cleared, /HttpOnly/i);
    assert.match(cleared, /Secure/i);
    assert.match(cleared, /SameSite=None/i);
    assert.match(cleared, /Partitioned/i);
  } finally {
    await app.close();
  }
});

test("Postgres RLS isolation via withTenant (runs when DATABASE_URL is reachable)", async (t) => {
  if (!process.env.DATABASE_URL) {
    if (process.env.CI) assert.fail("DATABASE_URL must be set in CI so the Postgres RLS test runs");
    t.skip("DATABASE_URL not set; skipping live Postgres RLS test");
    return;
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    if (process.env.CI) assert.fail("Postgres not reachable in CI; RLS test must not be skipped");
    t.skip("Postgres not reachable at DATABASE_URL; skipping live Postgres RLS test");
    return;
  }

  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const emailA = `rls-a-${tenantA.slice(0, 8)}@example.test`;
  const emailB = `rls-b-${tenantA.slice(0, 8)}@example.test`;
  const hashA = (randomUUID() + randomUUID()).replace(/-/g, "");
  const hashB = (randomUUID() + randomUUID()).replace(/-/g, "");
  const slugA = `rls-test-${tenantA.slice(0, 8)}`;
  const docA = SiteDocument.parse(makeValidSiteDocument(slugA));

  try {
    // Admin client (owner/superuser) seeds auth fixtures.
    await prisma.user.create({ data: { id: ownerA, email: emailA } });
    await prisma.user.create({ data: { id: ownerB, email: emailB } });
    await prisma.authOtpChallenge.create({
      data: { email: emailA, codeHash: "x", expiresAt: new Date(Date.now() + 60_000) },
    });
    await prisma.authOtpChallenge.create({
      data: { email: emailB, codeHash: "y", expiresAt: new Date(Date.now() + 60_000) },
    });

    await withTenant(tenantA, async (tx) => {
      await tx.tenant.create({
        data: { id: tenantA, slug: `t-${tenantA.slice(0, 8)}`, name: "Tenant A" },
      });
      const site = await tx.site.create({
        data: {
          tenantId: tenantA,
          ownerId: ownerA,
          slug: slugA,
          draft: docA,
        },
      });
      const version = await tx.siteVersion.create({
        data: {
          tenantId: tenantA,
          siteId: site.id,
          kind: "published",
          document: docA,
          createdBy: ownerA,
        },
      });
      await tx.site.update({
        where: { id: site.id },
        data: { publishedId: version.id },
      });
      await tx.siteVersion.create({
        data: {
          tenantId: tenantA,
          siteId: site.id,
          kind: "preview",
          document: docA,
          createdBy: ownerA,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
    });

    await withTenant(tenantB, async (tx) => {
      await tx.tenant.create({
        data: { id: tenantB, slug: `t-${tenantB.slice(0, 8)}`, name: "Tenant B" },
      });
      // Tenant B must see zero rows from Tenant A
      const sites = await tx.site.findMany({ where: { slug: slugA } });
      assert.equal(sites.length, 0);

      const deleted = await tx.site.deleteMany({ where: { slug: slugA } });
      assert.equal(deleted.count, 0);
    });

    // Public slug lookup sees published snapshot only & can insert RSVP with edit token hash
    const rsvpEditHash = hashRsvpEditToken(generateRsvpEditToken());
    const wrongRsvpEditHash = hashRsvpEditToken(generateRsvpEditToken());
    const pub = await withPublicRsvpEdit(slugA, rsvpEditHash, async (tx) => {
      const found = await tx.site.findUnique({
        where: { slug: slugA },
        include: { published: true },
      });
      if (found) {
        await tx.rsvp.create({
          data: {
            tenantId: found.tenantId,
            siteId: found.id,
            name: "RLS Guest",
            email: "rls-guest@example.test",
            attending: true,
            guestCount: 2,
            editTokenHash: rsvpEditHash,
          },
        });
      }
      return found;
    });
    assert.ok(pub?.published);
    assert.equal(pub.slug, slugA);

    // Duplicate email on same site is blocked by Postgres unique index
    await assert.rejects(
      withPublicRsvpEdit(slugA, wrongRsvpEditHash, (tx) =>
        tx.rsvp.create({
          data: {
            tenantId: pub.tenantId,
            siteId: pub.id,
            name: "Duplicate Guest",
            email: "rls-guest@example.test",
            attending: true,
            guestCount: 1,
            editTokenHash: wrongRsvpEditHash,
          },
        }),
      ),
    );

    // Wrong RSVP edit token sees 0 rows; valid token can read & update ONLY its own row
    const wrongEditRows = await withPublicRsvpEdit(slugA, wrongRsvpEditHash, (tx) =>
      tx.rsvp.findMany(),
    );
    assert.equal(wrongEditRows.length, 0);

    const updatedRsvp = await withPublicRsvpEdit(slugA, rsvpEditHash, async (tx) => {
      const row = await tx.rsvp.findUnique({ where: { editTokenHash: rsvpEditHash } });
      assert.ok(row);
      return tx.rsvp.update({ where: { id: row.id }, data: { guestCount: 3 } });
    });
    assert.equal(updatedRsvp.guestCount, 3);

    // Tenant A sees its updated RSVP; cross-tenant read by Tenant B returns 0 rows
    const rsvpsA = await withTenant(tenantA, (tx) =>
      tx.rsvp.findMany({ where: { siteId: pub.id } }),
    );
    assert.equal(rsvpsA.length, 1);
    assert.equal(rsvpsA[0]?.guestCount, 3);

    const rsvpsB = await withTenant(tenantB, (tx) =>
      tx.rsvp.findMany({ where: { siteId: pub.id } }),
    );
    assert.equal(rsvpsB.length, 0);

    // Preview version RLS exposes only that exact unexpired preview version
    const previewVer = await withTenant(tenantA, (tx) =>
      tx.siteVersion.findFirst({ where: { siteId: pub.id, kind: "preview" } }),
    );
    assert.ok(previewVer);
    const publicPreview = await withPreviewVersion(previewVer.id, (tx) =>
      tx.siteVersion.findUnique({ where: { id: previewVer.id } }),
    );
    assert.ok(publicPreview);
    assert.equal(publicPreview.kind, "preview");
    const wrongPreview = await withPreviewVersion(randomUUID(), (tx) =>
      tx.siteVersion.findUnique({ where: { id: previewVer.id } }),
    );
    assert.equal(wrongPreview, null);

    // --- Auth tables under RLS ---
    const expiresAt = new Date(Date.now() + 60_000);
    await prisma.authSession.create({
      data: { userId: ownerA, tenantId: tenantA, tokenHash: hashA, expiresAt },
    });
    await prisma.authSession.create({
      data: { userId: ownerB, tenantId: tenantA, tokenHash: hashB, expiresAt },
    });

    // users + OTP challenges are scoped by app.auth_email
    await withAuthContext({ email: emailA }, async (tx) => {
      const users = await tx.user.findMany({
        where: { email: { in: [emailA, emailB] } },
      });
      assert.deepEqual(users.map((u) => u.email), [emailA]);
      const challenges = await tx.authOtpChallenge.findMany({
        where: { email: { in: [emailA, emailB] } },
      });
      assert.deepEqual(challenges.map((c) => c.email), [emailA]);
    });

    // sessions are scoped by token hash / user id
    await withAuthContext({ tokenHash: hashA }, async (tx) => {
      const rows = await tx.authSession.findMany({
        where: { tokenHash: { in: [hashA, hashB] } },
      });
      assert.deepEqual(rows.map((r) => r.tokenHash), [hashA]);
    });
    await withAuthContext({ userId: ownerB }, async (tx) => {
      const rows = await tx.authSession.findMany({
        where: { tokenHash: { in: [hashA, hashB] } },
      });
      assert.deepEqual(rows.map((r) => r.tokenHash), [hashB]);
    });

    // no context -> nothing visible
    await withAuthContext({}, async (tx) => {
      assert.equal(
        (await tx.user.findMany({ where: { id: { in: [ownerA, ownerB] } } })).length,
        0,
      );
      assert.equal(
        (await tx.authSession.findMany({ where: { tokenHash: { in: [hashA, hashB] } } }))
          .length,
        0,
      );
    });

    // cannot insert a session for another user (WITH CHECK)
    await assert.rejects(
      withAuthContext({ userId: ownerA }, (tx) =>
        tx.authSession.create({
          data: {
            userId: ownerB,
            tenantId: tenantA,
            tokenHash: (randomUUID() + randomUUID()).replace(/-/g, ""),
            expiresAt,
          },
        }),
      ),
    );

    // DELETE privilege is revoked on auth tables
    await assert.rejects(
      withAuthContext({ userId: ownerA }, (tx) =>
        tx.user.deleteMany({ where: { id: ownerA } }),
      ),
      /permission denied|denied/i,
    );
  } finally {
    await withTenant(tenantA, (tx) =>
      tx.tenant.deleteMany({ where: { id: tenantA } }),
    );
    await withTenant(tenantB, (tx) =>
      tx.tenant.deleteMany({ where: { id: tenantB } }),
    );
    await prisma.authOtpChallenge.deleteMany({ where: { email: { in: [emailA, emailB] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerA, ownerB] } } });
    await prisma.$disconnect();
  }
});
