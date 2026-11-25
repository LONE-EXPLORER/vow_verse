import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { MAX_PREVIEW_TTL_SECONDS } from "@vowverse/contracts";
import { buildApp } from "../app";
import { loadConfig } from "../config";
import { SESSION_COOKIE_NAME } from "../plugins/auth";
import {
  loadPreviewKeyPair,
  signPreviewToken,
  verifyPreviewToken,
} from "../preview-jwt";
import type { OtpMailer } from "../repositories/types";
import { InMemoryRlsStore } from "./memory-rls-store";

const TEST_ORIGIN = "http://localhost:3000";

function makeDoc(slug: string, hashtag = "#DraftTag") {
  return {
    schemaVersion: 1 as const,
    slug,
    template: "royal-heritage" as const,
    theme: "traditional-indian" as const,
    locale: "en" as const,
    bride: { firstName: "Ananya", parents: "D/o Mr. & Mrs. Sharma" },
    groom: { firstName: "Rohan", parents: "S/o Mr. & Mrs. Verma" },
    hashtag,
    events: [
      {
        id: "wedding",
        name: "Wedding",
        startsAt: "2027-02-13T19:30:00+05:30",
        venue: "Lakeview Mandap, Udaipur",
      },
    ],
    sections: [
      { kind: "opening" as const },
      { kind: "couple" as const, story: "Draft story" },
      { kind: "events" as const },
    ],
  };
}

class SpyOtpMailer implements OtpMailer {
  sent = new Map<string, string[]>();
  async sendOtp(email: string, code: string) {
    const list = this.sent.get(email) ?? [];
    list.push(code);
    this.sent.set(email, list);
  }
  latest(email: string) {
    const list = this.sent.get(email) ?? [];
    return list[list.length - 1]!;
  }
}

async function signUp(
  app: FastifyInstance,
  mailer: SpyOtpMailer,
  email: string,
  name: string,
) {
  const h = { "x-requested-with": "test" };
  await app.inject({
    method: "POST",
    url: "/v1/auth/otp/request",
    headers: h,
    payload: { email },
  });
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/otp/verify",
    headers: h,
    payload: { email, code: mailer.latest(email), name },
  });
  assert.equal(res.statusCode, 200);
  const raw = ([] as string[])
    .concat(res.headers["set-cookie"] as string | string[])
    .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))!;
  return { cookie: raw.split(";")[0]!, user: res.json().user };
}

test("preview JWT supports Ed25519, ES256, and RS256 and enforces expiry, slug scoping, and signature integrity", () => {
  const ed = generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const ec = generateKeyPairSync("ec", {
    namedCurve: "P-256",
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const rsa = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  const nowMs = 1_800_000_000_000;
  const siteId = randomUUID();
  const versionId = randomUUID();

  for (const rawPair of [ed, ec, rsa]) {
    const kp = loadPreviewKeyPair(rawPair.privateKey, rawPair.publicKey);
    const { token } = signPreviewToken(
      { siteId, versionId, slug: "ananya-rohan", ttlSeconds: 3600 },
      kp.privateKey,
      nowMs,
    );

    const verified = verifyPreviewToken(token, kp.publicKey, "ananya-rohan", nowMs + 1000);
    assert.ok(verified);
    assert.equal(verified.siteId, siteId);
    assert.equal(verified.versionId, versionId);
    assert.equal(verified.slug, "ananya-rohan");

    // Wrong slug rejected
    assert.equal(verifyPreviewToken(token, kp.publicKey, "other-slug", nowMs + 1000), null);
    // Expired token rejected
    assert.equal(verifyPreviewToken(token, kp.publicKey, "ananya-rohan", nowMs + 3601 * 1000), null);
    // Tampered payload rejected
    const [h, p, s] = token.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        aud: "vowverse:preview",
        sub: siteId,
        ver: versionId,
        slug: "other-slug",
        iat: Math.floor(nowMs / 1000),
        exp: Math.floor(nowMs / 1000) + 3600,
      }),
    ).toString("base64url");
    assert.equal(verifyPreviewToken(`${h}.${tamperedPayload}.${s}`, kp.publicKey, "other-slug", nowMs), null);
  }

  // TTL > 24 hours rejected at sign time
  const kp = loadPreviewKeyPair(ed.privateKey, ed.publicKey);
  assert.throws(() =>
    signPreviewToken(
      { siteId, versionId, slug: "ananya-rohan", ttlSeconds: MAX_PREVIEW_TTL_SECONDS + 1 },
      kp.privateKey,
      nowMs,
    ),
  );
});

test("P1 publishing and preview flow: draft 404 publicly, frozen preview works, scoped to one site, visible after publish", async () => {
  const kp = generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  const store = new InMemoryRlsStore();
  const mailer = new SpyOtpMailer();
  const app = await buildApp({
    config: loadConfig({
      CORS_ORIGINS: TEST_ORIGIN,
      PREVIEW_JWT_PRIVATE_KEY: kp.privateKey,
      PREVIEW_JWT_PUBLIC_KEY: kp.publicKey,
    }),
    authRepo: store,
    siteRepo: store,
    rsvpRepo: store,
    memberRepo: store,
    otpMailer: mailer,
  });

  try {
    const coupleA = await signUp(app, mailer, "owner-a@example.com", "Ananya");
    const coupleB = await signUp(app, mailer, "owner-b@example.com", "Meera");

    // Create draft site A and draft site B
    const createA = await app.inject({
      method: "POST",
      url: "/v1/sites",
      headers: { cookie: coupleA.cookie, origin: TEST_ORIGIN },
      payload: { document: makeDoc("draft-ananya", "#FrozenPreview") },
    });
    assert.equal(createA.statusCode, 201);
    const siteA = createA.json().site;
    assert.equal(siteA.publishedId, null);

    const createB = await app.inject({
      method: "POST",
      url: "/v1/sites",
      headers: { cookie: coupleB.cookie, origin: TEST_ORIGIN },
      payload: { document: makeDoc("draft-meera", "#MeeraDraft") },
    });
    assert.equal(createB.statusCode, 201);

    // Draft site A returns 404 publicly
    const pubBefore = await app.inject({
      method: "GET",
      url: "/v1/public/sites/draft-ananya",
    });
    assert.equal(pubBefore.statusCode, 404);

    // Couple B cannot create preview link for Couple A's site
    const crossPreview = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteA.id}/preview`,
      headers: { cookie: coupleB.cookie, origin: TEST_ORIGIN },
      payload: { ttlSeconds: 3600 },
    });
    assert.equal(crossPreview.statusCode, 404);

    // TTL > 24h rejected with 400
    const badTtl = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteA.id}/preview`,
      headers: { cookie: coupleA.cookie, origin: TEST_ORIGIN },
      payload: { ttlSeconds: MAX_PREVIEW_TTL_SECONDS + 60 },
    });
    assert.equal(badTtl.statusCode, 400);

    // Couple A creates a preview link for draft site A
    const previewRes = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteA.id}/preview`,
      headers: { cookie: coupleA.cookie, origin: TEST_ORIGIN },
      payload: { ttlSeconds: 3600 },
    });
    assert.equal(previewRes.statusCode, 201);
    const { token, previewPath, versionId, expiresAt } = previewRes.json();
    assert.ok(token);
    assert.ok(versionId);
    assert.ok(expiresAt);
    assert.ok(previewPath.startsWith("/draft-ananya?preview="));

    // Edit draft A after creating preview — preview remains a frozen snapshot!
    const editRes = await app.inject({
      method: "PUT",
      url: `/v1/sites/${siteA.id}`,
      headers: { cookie: coupleA.cookie, origin: TEST_ORIGIN },
      payload: { document: makeDoc("draft-ananya", "#LiveUpdatedDraft") },
    });
    assert.equal(editRes.statusCode, 200);

    // Draft site A IS viewable via its preview link and returns frozen snapshot
    const viewPreview = await app.inject({
      method: "GET",
      url: "/v1/public/sites/draft-ananya/preview",
      headers: { "x-preview-token": token },
    });
    assert.equal(viewPreview.statusCode, 200);
    assert.equal(viewPreview.headers["x-robots-tag"], "noindex, nofollow");
    assert.match(String(viewPreview.headers["cache-control"]), /no-store/);
    assert.equal(viewPreview.json().preview, true);
    assert.equal(viewPreview.json().document.hashtag, "#FrozenPreview");

    // Token scoped to site A cannot view site B
    const wrongSite = await app.inject({
      method: "GET",
      url: "/v1/public/sites/draft-meera/preview",
      headers: { "x-preview-token": token },
    });
    assert.equal(wrongSite.statusCode, 404);

    // Invalid token returns 404
    const badToken = await app.inject({
      method: "GET",
      url: "/v1/public/sites/draft-ananya/preview?token=invalid.jwt.token",
    });
    assert.equal(badToken.statusCode, 404);

    // Still 404 publicly before publish
    const stillUnpub = await app.inject({
      method: "GET",
      url: "/v1/public/sites/draft-ananya",
    });
    assert.equal(stillUnpub.statusCode, 404);

    // Publish site A -> now publicly visible with latest draft
    const pubAction = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteA.id}/publish`,
      headers: { cookie: coupleA.cookie, origin: TEST_ORIGIN },
    });
    assert.equal(pubAction.statusCode, 200);

    const pubAfter = await app.inject({
      method: "GET",
      url: "/v1/public/sites/draft-ananya",
    });
    assert.equal(pubAfter.statusCode, 200);
    assert.equal(pubAfter.json().document.hashtag, "#LiveUpdatedDraft");
  } finally {
    await app.close();
  }
});
