import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../app";
import { loadConfig } from "../config";
import { InMemoryRlsStore } from "./memory-rls-store";
import type { OtpMailer } from "../repositories/types";

class NoopMailer implements OtpMailer {
  async sendOtp(): Promise<void> {}
}

async function withApp(fn: (app: Awaited<ReturnType<typeof buildApp>>) => Promise<void>) {
  const store = new InMemoryRlsStore();
  const app = await buildApp({
    config: loadConfig({ CORS_ORIGINS: "http://localhost:3000" }),
    authRepo: store,
    siteRepo: store,
    rsvpRepo: store,
    memberRepo: store,
    otpMailer: new NoopMailer(),
  });
  try {
    await fn(app);
  } finally {
    await app.close();
  }
}

test("generates x-request-id when absent", async () => {
  await withApp(async (app) => {
    const res = await app.inject({ method: "GET", url: "/healthz" });
    assert.ok(res.headers["x-request-id"]);
  });
});

test("echoes a valid x-request-id", async () => {
  await withApp(async (app) => {
    const res = await app.inject({ method: "GET", url: "/healthz", headers: { "x-request-id": "abc-123" } });
    assert.equal(res.headers["x-request-id"], "abc-123");
  });
});

test("replaces an invalid x-request-id", async () => {
  await withApp(async (app) => {
    const res = await app.inject({ method: "GET", url: "/healthz", headers: { "x-request-id": "bad id with spaces" } });
    assert.notEqual(res.headers["x-request-id"], "bad id with spaces");
    assert.ok(res.headers["x-request-id"]);
  });
});
