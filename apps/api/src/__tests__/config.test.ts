import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../config";

const prodMail = { MAIL_PROVIDER: "resend", RESEND_API_KEY: "k", MAIL_FROM: "a@b.co" };

test("production requires SESSION_SECRET >= 32 chars", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production", ...prodMail } as any), /SESSION_SECRET/);
  assert.throws(
    () => loadConfig({ NODE_ENV: "production", SESSION_SECRET: "short-secret-123456", ...prodMail } as any),
    /SESSION_SECRET/,
  );
  const c = loadConfig({ NODE_ENV: "production", SESSION_SECRET: "x".repeat(32), ...prodMail } as any);
  assert.equal(c.sessionSecret, "x".repeat(32));
});

test("production rejects console mailer", () => {
  assert.throws(
    () => loadConfig({ NODE_ENV: "production", SESSION_SECRET: "x".repeat(32) } as any),
    /MAIL_PROVIDER/,
  );
});

test("dev falls back to random secret and console mail", () => {
  const c = loadConfig({} as any);
  assert.ok(c.sessionSecret.length >= 32);
  assert.equal(c.mail.provider, "console");
});

test("REDIS_URL is trimmed; unset or empty yields undefined", () => {
  assert.equal(loadConfig({ REDIS_URL: " redis://h:6379 " } as any).redisUrl, "redis://h:6379");
  assert.equal(loadConfig({ REDIS_URL: "" } as any).redisUrl, undefined);
  assert.equal(loadConfig({} as any).redisUrl, undefined);
});

test("TRUST_PROXY is true only for 'true' or '1'", () => {
  assert.equal(loadConfig({ TRUST_PROXY: "true" } as any).trustProxy, true);
  assert.equal(loadConfig({ TRUST_PROXY: "1" } as any).trustProxy, true);
  assert.equal(loadConfig({ TRUST_PROXY: "yes" } as any).trustProxy, false);
  assert.equal(loadConfig({} as any).trustProxy, false);
});

test("PREVIEW_JWT keys validate keypair match and reject partial/mismatched config", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const pairA = generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const pairB = generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  const ok = loadConfig({
    PREVIEW_JWT_PRIVATE_KEY: pairA.privateKey,
    PREVIEW_JWT_PUBLIC_KEY: pairA.publicKey,
  } as any);
  assert.ok(ok.previewJwt);

  assert.throws(
    () => loadConfig({ PREVIEW_JWT_PRIVATE_KEY: pairA.privateKey } as any),
    /PREVIEW_JWT_PRIVATE_KEY/,
  );

  assert.throws(
    () =>
      loadConfig({
        PREVIEW_JWT_PRIVATE_KEY: pairA.privateKey,
        PREVIEW_JWT_PUBLIC_KEY: pairB.publicKey,
      } as any),
    /matching keypair/,
  );
});

test("CAPTCHA_PROVIDER validates provider and requires CAPTCHA_SECRET_KEY when enabled", () => {
  assert.equal(loadConfig({} as any).captcha.provider, "none");
  assert.equal(
    loadConfig({ CAPTCHA_PROVIDER: "turnstile", CAPTCHA_SECRET_KEY: "ts-secret" } as any).captcha
      .provider,
    "turnstile",
  );
  assert.equal(
    loadConfig({ CAPTCHA_PROVIDER: "hcaptcha", CAPTCHA_SECRET_KEY: "hc-secret" } as any).captcha
      .provider,
    "hcaptcha",
  );
  assert.throws(
    () => loadConfig({ CAPTCHA_PROVIDER: "turnstile" } as any),
    /CAPTCHA_SECRET_KEY/,
  );
  assert.throws(
    () => loadConfig({ CAPTCHA_PROVIDER: "unknown" } as any),
    /CAPTCHA_PROVIDER/,
  );
});
