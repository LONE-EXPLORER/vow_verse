import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCaptchaVerifier,
  HCaptchaVerifier,
  NoopCaptchaVerifier,
  TurnstileCaptchaVerifier,
} from "../captcha";

test("NoopCaptchaVerifier is disabled and always returns ok", async () => {
  const verifier = new NoopCaptchaVerifier();
  assert.equal(verifier.enabled, false);
  assert.deepEqual(await verifier.verify(undefined), { ok: true });
});

test("TurnstileCaptchaVerifier posts form payload and fails closed on errors", async () => {
  const calls: Array<{ url: string; body: string }> = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = String(init?.body ?? "");
    calls.push({ url: String(url), body });
    const params = new URLSearchParams(body);
    if (params.get("response") === "good-token") {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    if (params.get("response") === "http-500") {
      return new Response("error", { status: 500 });
    }
    if (params.get("response") === "network-fail") {
      throw new Error("ECONNRESET");
    }
    return new Response(
      JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }),
      { status: 200 },
    );
  }) as typeof fetch;

  const verifier = new TurnstileCaptchaVerifier("secret-ts", fakeFetch);
  assert.equal(verifier.enabled, true);

  // Missing token fails closed without outbound fetch
  const missing = await verifier.verify("");
  assert.equal(missing.ok, false);
  assert.equal(calls.length, 0);

  // Valid token succeeds with remoteip forwarded
  const ok = await verifier.verify("good-token", "203.0.113.5");
  assert.deepEqual(ok, { ok: true });
  assert.equal(
    calls[0]?.url,
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
  );
  const sent = new URLSearchParams(calls[0]?.body);
  assert.equal(sent.get("secret"), "secret-ts");
  assert.equal(sent.get("response"), "good-token");
  assert.equal(sent.get("remoteip"), "203.0.113.5");

  // Invalid token fails closed with provider error codes
  const bad = await verifier.verify("bad-token");
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errorCodes, ["invalid-input-response"]);

  // Provider 500 and network error fail closed
  const serverErr = await verifier.verify("http-500");
  assert.equal(serverErr.ok, false);

  const netErr = await verifier.verify("network-fail");
  assert.equal(netErr.ok, false);
});

test("HCaptchaVerifier posts to hCaptcha siteverify and createCaptchaVerifier routes providers", async () => {
  let calledUrl = "";
  const fakeFetch = (async (url: string | URL | Request) => {
    calledUrl = String(url);
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }) as typeof fetch;

  const hcaptcha = createCaptchaVerifier(
    { provider: "hcaptcha", secretKey: "secret-hc" },
    fakeFetch,
  );
  assert.ok(hcaptcha instanceof HCaptchaVerifier);
  const res = await hcaptcha.verify("hc-token");
  assert.equal(res.ok, true);
  assert.equal(calledUrl, "https://api.hcaptcha.com/siteverify");

  const noop = createCaptchaVerifier({ provider: "none" });
  assert.equal(noop.enabled, false);
});
