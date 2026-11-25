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
    schemaVersion: 1 as const,
    slug,
    template: "editorial-modern" as const,
    theme: "royal-jaipur" as const,
    locale: "en" as const,
    bride: { firstName: "Diya" },
    groom: { firstName: "Aarav" },
    events: [
      {
        id: "wedding",
        name: "Wedding",
        startsAt: "2027-03-10T18:30:00+05:30",
        venue: "Rambagh Palace, Jaipur",
      },
    ],
    sections: [
      { kind: "opening" as const },
      { kind: "couple" as const },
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

async function signIn(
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

test("Member invites, RBAC (owner, editor/cohost, viewer), last-owner guard, and tenant isolation", async () => {
  const store = new InMemoryRlsStore();
  const mailer = new SpyOtpMailer();
  const app = await buildApp({
    config: loadConfig({ CORS_ORIGINS: TEST_ORIGIN }),
    authRepo: store,
    siteRepo: store,
    rsvpRepo: store,
    memberRepo: store,
    otpMailer: mailer,
  });

  try {
    const owner = await signIn(app, mailer, "owner@wedding.test", "Diya");
    const otherTenant = await signIn(app, mailer, "other@wedding.test", "Other");

    // Owner creates and publishes a site
    const siteRes = await app.inject({
      method: "POST",
      url: "/v1/sites",
      headers: { cookie: owner.cookie, origin: TEST_ORIGIN },
      payload: { document: makeDoc("diya-aarav") },
    });
    assert.equal(siteRes.statusCode, 201);
    const siteId = siteRes.json().site.id as string;

    // Owner cannot demote or remove themselves when they are the only owner
    const demoteSelf = await app.inject({
      method: "PATCH",
      url: `/v1/members/${owner.user.userId}`,
      headers: { cookie: owner.cookie, origin: TEST_ORIGIN },
      payload: { role: "cohost" },
    });
    assert.equal(demoteSelf.statusCode, 400);
    assert.equal(demoteSelf.json().error, "cannot_demote_last_owner");

    const removeSelf = await app.inject({
      method: "DELETE",
      url: `/v1/members/${owner.user.userId}`,
      headers: { cookie: owner.cookie, origin: TEST_ORIGIN },
    });
    assert.equal(removeSelf.statusCode, 400);
    assert.equal(removeSelf.json().error, "cannot_remove_last_owner");

    // Owner invites an "editor" (mapped to cohost) and a "viewer"
    const inviteEditor = await app.inject({
      method: "POST",
      url: "/v1/members/invite",
      headers: { cookie: owner.cookie, origin: TEST_ORIGIN },
      payload: { email: "planner@wedding.test", role: "editor", name: "Planner" },
    });
    assert.equal(inviteEditor.statusCode, 201);
    assert.equal(inviteEditor.json().member.role, "cohost");

    const inviteViewer = await app.inject({
      method: "POST",
      url: "/v1/members/invite",
      headers: { cookie: owner.cookie, origin: TEST_ORIGIN },
      payload: { email: "uncle@wedding.test", role: "viewer", name: "Uncle" },
    });
    assert.equal(inviteViewer.statusCode, 201);
    assert.equal(inviteViewer.json().member.role, "viewer");
    const viewerUserId = inviteViewer.json().member.userId as string;

    // Invited members sign in via OTP and inherit their tenant + role
    const cohost = await signIn(app, mailer, "planner@wedding.test", "Planner");
    assert.equal(cohost.user.tenantId, owner.user.tenantId);
    assert.equal(cohost.user.role, "cohost");

    const viewer = await signIn(app, mailer, "uncle@wedding.test", "Uncle");
    assert.equal(viewer.user.tenantId, owner.user.tenantId);
    assert.equal(viewer.user.role, "viewer");

    // Viewer RBAC checks: blocked from mutations, previews, RSVPs, CSV export, and member invites
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/v1/sites/${siteId}/preview`,
          headers: { cookie: viewer.cookie, origin: TEST_ORIGIN },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/v1/sites/${siteId}/publish`,
          headers: { cookie: viewer.cookie, origin: TEST_ORIGIN },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await app.inject({
          method: "GET",
          url: `/v1/sites/${siteId}/rsvps`,
          headers: { cookie: viewer.cookie },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await app.inject({
          method: "GET",
          url: `/v1/sites/${siteId}/rsvps.csv`,
          headers: { cookie: viewer.cookie },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/v1/members/invite",
          headers: { cookie: viewer.cookie, origin: TEST_ORIGIN },
          payload: { email: "x@wedding.test", role: "viewer" },
        })
      ).statusCode,
      403,
    );

    // Cohost (editor) RBAC checks: CAN preview, publish, read RSVPs; CANNOT delete site or invite members
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/v1/sites/${siteId}/preview`,
          headers: { cookie: cohost.cookie, origin: TEST_ORIGIN },
        })
      ).statusCode,
      201,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: `/v1/sites/${siteId}/publish`,
          headers: { cookie: cohost.cookie, origin: TEST_ORIGIN },
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await app.inject({
          method: "GET",
          url: `/v1/sites/${siteId}/rsvps`,
          headers: { cookie: cohost.cookie },
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await app.inject({
          method: "DELETE",
          url: `/v1/sites/${siteId}`,
          headers: { cookie: cohost.cookie, origin: TEST_ORIGIN },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/v1/members/invite",
          headers: { cookie: cohost.cookie, origin: TEST_ORIGIN },
          payload: { email: "y@wedding.test", role: "viewer" },
        })
      ).statusCode,
      403,
    );

    // Cross-tenant isolation: otherTenant only sees their own 1 member and cannot touch owner's members
    const otherList = await app.inject({
      method: "GET",
      url: "/v1/members",
      headers: { cookie: otherTenant.cookie },
    });
    assert.equal(otherList.statusCode, 200);
    assert.equal(otherList.json().members.length, 1);

    const crossRemove = await app.inject({
      method: "DELETE",
      url: `/v1/members/${viewerUserId}`,
      headers: { cookie: otherTenant.cookie, origin: TEST_ORIGIN },
    });
    assert.equal(crossRemove.statusCode, 404);

    // Owner updates viewer -> cohost, then removes them
    const promote = await app.inject({
      method: "PATCH",
      url: `/v1/members/${viewerUserId}`,
      headers: { cookie: owner.cookie, origin: TEST_ORIGIN },
      payload: { role: "cohost" },
    });
    assert.equal(promote.statusCode, 200);
    assert.equal(promote.json().member.role, "cohost");

    const remove = await app.inject({
      method: "DELETE",
      url: `/v1/members/${viewerUserId}`,
      headers: { cookie: owner.cookie, origin: TEST_ORIGIN },
    });
    assert.equal(remove.statusCode, 204);

    const finalList = await app.inject({
      method: "GET",
      url: "/v1/members",
      headers: { cookie: owner.cookie },
    });
    assert.equal(finalList.statusCode, 200);
    assert.equal(finalList.json().members.length, 2);
  } finally {
    await app.close();
  }
});
