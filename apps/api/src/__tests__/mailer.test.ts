import assert from "node:assert/strict";
import { test } from "node:test";
import { ResendOtpMailer } from "../app";

test("ResendOtpMailer posts the OTP to Resend", async () => {
  let url = "";
  let init: RequestInit | undefined;
  const fakeFetch = (async (u: string | URL | Request, i?: RequestInit) => {
    url = String(u);
    init = i;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  const mailer = new ResendOtpMailer("test-key", "noreply@example.com", fakeFetch);
  await mailer.sendOtp("a@example.com", "123456");

  assert.equal(url, "https://api.resend.com/emails");
  assert.equal(init?.method, "POST");
  const headers = init?.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer test-key");
  const body = JSON.parse(String(init?.body));
  assert.equal(body.from, "noreply@example.com");
  assert.deepEqual(body.to, ["a@example.com"]);
  assert.match(body.text, /123456/);
});

test("ResendOtpMailer throws on provider error", async () => {
  const fakeFetch = (async () =>
    new Response("boom", { status: 500 })) as typeof fetch;
  const mailer = new ResendOtpMailer("k", "f@example.com", fakeFetch);
  await assert.rejects(
    mailer.sendOtp("a@example.com", "123456"),
    /Mail provider error: HTTP 500/,
  );
});
