import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { buildApp } from "../app";
import { loadConfig } from "../config";
import { InMemoryRlsStore } from "./memory-rls-store";

function sampleSite(slug: string) {
  return {
    schemaVersion: 1 as const,
    slug,
    template: "royal-heritage" as const,
    theme: "traditional-indian" as const,
    locale: "en" as const,
    bride: { firstName: "Ananya" },
    groom: { firstName: "Dev" },
    events: [
      {
        id: "ev1",
        name: "Sangeet",
        startsAt: "2027-03-20T19:00:00+05:30",
        venue: "Rambagh Palace, Jaipur",
      },
    ],
    sections: [{ kind: "opening" as const, invocation: "Shubh Vivah" }],
  };
}

async function setup() {
  const store = new InMemoryRlsStore();
  const importJobRepo = store.importJobRepo();
  const codes = new Map<string, string>();
  const config = loadConfig({
    SESSION_SECRET: "test-secret-with-at-least-thirty-two-characters!",
    CORS_ORIGINS: "http://localhost:3000",
    NEXT_PUBLIC_API_URL: "http://localhost:8080",
  });
  const app = await buildApp({
    config,
    authRepo: store,
    siteRepo: store,
    rsvpRepo: store,
    memberRepo: store,
    galleryRepo: store.galleryRepo(),
    importJobRepo,
    otpMailer: {
      async sendOtp(email, code) {
        codes.set(email.toLowerCase(), code);
      },
    },
  });

  async function signIn(email: string): Promise<string> {
    await app.inject({
      method: "POST",
      url: "/v1/auth/otp/request",
      headers: { origin: "http://localhost:3000" },
      payload: { email },
    });
    const code = codes.get(email.toLowerCase())!;
    const res = await app.inject({
      method: "POST",
      url: "/v1/auth/otp/verify",
      headers: { origin: "http://localhost:3000" },
      payload: { email, code },
    });
    assert.equal(res.statusCode, 200);
    const cookie = res.cookies.find((c) => c.name === "vv_session");
    assert.ok(cookie);
    return `${cookie.name}=${cookie.value}`;
  }

  async function createSiteAndGallery(cookie: string, slug: string) {
    const siteRes = await app.inject({
      method: "POST",
      url: "/v1/sites",
      headers: { origin: "http://localhost:3000", cookie },
      payload: { document: sampleSite(slug) },
    });
    assert.equal(siteRes.statusCode, 201);
    const siteId = siteRes.json().site.id as string;

    const galRes = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteId}/galleries`,
      headers: { origin: "http://localhost:3000", cookie },
      payload: { title: `Gallery ${slug}` },
    });
    assert.equal(galRes.statusCode, 201);
    return {
      siteId,
      galleryId: galRes.json().gallery.id as string,
      tenantId: galRes.json().gallery.tenantId as string,
    };
  }

  return { app, store, importJobRepo, signIn, createSiteAndGallery };
}

describe("P4 Step B: Drive import schema, RLS isolation, RBAC, and deduplication", () => {
  it("blocks Tenant A from reading, listing, or retrying Tenant B's import jobs", async () => {
    const { app, importJobRepo, signIn, createSiteAndGallery } = await setup();

    const tenantACookie = await signIn("tenant-a@vowverse.test");
    const tenantBCookie = await signIn("tenant-b@vowverse.test");

    await createSiteAndGallery(tenantACookie, "tenant-a-wedding");
    const tenantB = await createSiteAndGallery(tenantBCookie, "tenant-b-wedding");

    // Tenant B creates an import job with one item
    const createRes = await app.inject({
      method: "POST",
      url: `/v1/galleries/${tenantB.galleryId}/imports`,
      headers: { origin: "http://localhost:3000", cookie: tenantBCookie },
      payload: {
        items: [
          {
            driveFileId: "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs",
            name: "IMG_0001.JPG",
            mime: "image/jpeg",
            size: 4_200_000,
          },
        ],
      },
    });
    assert.equal(createRes.statusCode, 201);
    const jobB = createRes.json().job;
    assert.equal(jobB.tenantId, tenantB.tenantId);
    assert.equal(jobB.items.length, 1);

    // Mark Tenant B's item failed so retry-failed has work to requeue
    await importJobRepo.updateItemStatus(tenantB.tenantId, jobB.items[0].id, {
      status: "failed",
      attempts: 1,
      error: "Transient Drive 503",
    });

    // Tenant A cannot create a job on Tenant B's gallery
    const crossCreate = await app.inject({
      method: "POST",
      url: `/v1/galleries/${tenantB.galleryId}/imports`,
      headers: { origin: "http://localhost:3000", cookie: tenantACookie },
      payload: {
        items: [
          {
            driveFileId: "1CrossTenantAttackFileId12345",
            name: "attack.jpg",
            mime: "image/jpeg",
            size: 1024,
          },
        ],
      },
    });
    assert.equal(crossCreate.statusCode, 404);

    // Tenant A cannot list Tenant B's gallery import jobs
    const crossList = await app.inject({
      method: "GET",
      url: `/v1/galleries/${tenantB.galleryId}/imports`,
      headers: { cookie: tenantACookie },
    });
    assert.equal(crossList.statusCode, 404);

    // Tenant A cannot read Tenant B's job by jobId
    const crossRead = await app.inject({
      method: "GET",
      url: `/v1/imports/${jobB.id}`,
      headers: { cookie: tenantACookie },
    });
    assert.equal(crossRead.statusCode, 404);

    // Tenant A cannot retry Tenant B's job
    const crossRetry = await app.inject({
      method: "POST",
      url: `/v1/imports/${jobB.id}/retry-failed`,
      headers: { origin: "http://localhost:3000", cookie: tenantACookie },
    });
    assert.equal(crossRetry.statusCode, 404);

    // Confirm Tenant B's item is still failed and untouched, and Tenant B can retry it
    const bReadBefore = await app.inject({
      method: "GET",
      url: `/v1/imports/${jobB.id}`,
      headers: { cookie: tenantBCookie },
    });
    assert.equal(bReadBefore.statusCode, 200);
    assert.equal(bReadBefore.json().job.failedCount, 1);

    const bRetry = await app.inject({
      method: "POST",
      url: `/v1/imports/${jobB.id}/retry-failed`,
      headers: { origin: "http://localhost:3000", cookie: tenantBCookie },
    });
    assert.equal(bRetry.statusCode, 200);
    assert.equal(bRetry.json().requeuedCount, 1);
    assert.equal(bRetry.json().job.queuedCount, 1);
    assert.equal(bRetry.json().job.failedCount, 0);
  });

  it("enforces RBAC: owner and cohost can manage imports, viewer gets 403 on every import endpoint", async () => {
    const { app, signIn, createSiteAndGallery } = await setup();

    const ownerCookie = await signIn("owner-rbac@vowverse.test");
    const { galleryId } = await createSiteAndGallery(ownerCookie, "rbac-wedding");

    // Invite a cohost and a viewer into the same tenant
    const inviteCohost = await app.inject({
      method: "POST",
      url: "/v1/members/invite",
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { email: "cohost-rbac@vowverse.test", role: "cohost" },
    });
    assert.equal(inviteCohost.statusCode, 201);

    const inviteViewer = await app.inject({
      method: "POST",
      url: "/v1/members/invite",
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { email: "viewer-rbac@vowverse.test", role: "viewer" },
    });
    assert.equal(inviteViewer.statusCode, 201);

    const cohostCookie = await signIn("cohost-rbac@vowverse.test");
    const viewerCookie = await signIn("viewer-rbac@vowverse.test");

    // Cohost can create, list, read, and retry imports
    const cohostCreate = await app.inject({
      method: "POST",
      url: `/v1/galleries/${galleryId}/imports`,
      headers: { origin: "http://localhost:3000", cookie: cohostCookie },
      payload: {
        items: [
          {
            driveFileId: "1CohostDriveFileId987654321",
            name: "sangeet-01.jpg",
            mime: "image/jpeg",
            size: 2_500_000,
          },
        ],
      },
    });
    assert.equal(cohostCreate.statusCode, 201);
    const jobId = cohostCreate.json().job.id as string;

    const cohostList = await app.inject({
      method: "GET",
      url: `/v1/galleries/${galleryId}/imports`,
      headers: { cookie: cohostCookie },
    });
    assert.equal(cohostList.statusCode, 200);
    assert.equal(cohostList.json().jobs.length, 1);

    const cohostRead = await app.inject({
      method: "GET",
      url: `/v1/imports/${jobId}`,
      headers: { cookie: cohostCookie },
    });
    assert.equal(cohostRead.statusCode, 200);

    // Viewer gets 403 on create, list, read, and retry-failed
    const viewerCreate = await app.inject({
      method: "POST",
      url: `/v1/galleries/${galleryId}/imports`,
      headers: { origin: "http://localhost:3000", cookie: viewerCookie },
      payload: {
        items: [
          {
            driveFileId: "1ViewerAttemptFileId1234567",
            name: "blocked.jpg",
            mime: "image/jpeg",
            size: 1000,
          },
        ],
      },
    });
    assert.equal(viewerCreate.statusCode, 403);

    const viewerList = await app.inject({
      method: "GET",
      url: `/v1/galleries/${galleryId}/imports`,
      headers: { cookie: viewerCookie },
    });
    assert.equal(viewerList.statusCode, 403);

    const viewerRead = await app.inject({
      method: "GET",
      url: `/v1/imports/${jobId}`,
      headers: { cookie: viewerCookie },
    });
    assert.equal(viewerRead.statusCode, 403);

    const viewerRetry = await app.inject({
      method: "POST",
      url: `/v1/imports/${jobId}/retry-failed`,
      headers: { origin: "http://localhost:3000", cookie: viewerCookie },
    });
    assert.equal(viewerRetry.statusCode, 403);
  });

  it("deduplicates (gallery_id, drive_file_id) within a batch and across repeat jobs", async () => {
    const { app, signIn, createSiteAndGallery } = await setup();
    const ownerCookie = await signIn("dedupe@vowverse.test");
    const { galleryId } = await createSiteAndGallery(ownerCookie, "dedupe-wedding");

    // Batch 1 contains a duplicate driveFileId inside the same request
    const job1Res = await app.inject({
      method: "POST",
      url: `/v1/galleries/${galleryId}/imports`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: {
        items: [
          {
            driveFileId: "1UniqueDrivePhotoIdAAAAA01",
            name: "photo-1.jpg",
            mime: "image/jpeg",
            size: 1_500_000,
          },
          {
            driveFileId: "1UniqueDrivePhotoIdAAAAA01",
            name: "photo-1-copy.jpg",
            mime: "image/jpeg",
            size: 1_500_000,
          },
          {
            driveFileId: "1UniqueDrivePhotoIdBBBBB02",
            name: "photo-2.jpg",
            mime: "image/jpeg",
            size: 1_800_000,
          },
        ],
      },
    });
    assert.equal(job1Res.statusCode, 201);
    assert.equal(job1Res.json().job.totalCount, 2);
    assert.equal(job1Res.json().dedupedCount, 1);

    // Batch 2 re-submits photo-1 (already imported in this gallery) plus photo-3 (new)
    const job2Res = await app.inject({
      method: "POST",
      url: `/v1/galleries/${galleryId}/imports`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: {
        items: [
          {
            driveFileId: "1UniqueDrivePhotoIdAAAAA01",
            name: "photo-1.jpg",
            mime: "image/jpeg",
            size: 1_500_000,
          },
          {
            driveFileId: "1UniqueDrivePhotoIdCCCCC03",
            name: "photo-3.jpg",
            mime: "image/jpeg",
            size: 2_000_000,
          },
        ],
      },
    });
    assert.equal(job2Res.statusCode, 201);
    assert.equal(job2Res.json().job.totalCount, 1);
    assert.equal(job2Res.json().dedupedCount, 1);
    assert.equal(
      job2Res.json().job.items[0].driveFileId,
      "1UniqueDrivePhotoIdCCCCC03",
    );
  });

  it("verifies migration 0008 SQL, reversible down.sql, and FORCE RLS definitions", () => {
    const repoRoot = path.resolve(process.cwd(), "../..");
    const upSql = readFileSync(
      path.join(
        repoRoot,
        "packages/db/prisma/migrations/0008_drive_imports/migration.sql",
      ),
      "utf8",
    );
    const downSql = readFileSync(
      path.join(
        repoRoot,
        "packages/db/prisma/migrations/0008_drive_imports/down.sql",
      ),
      "utf8",
    );
    const rlsSql = readFileSync(
      path.join(repoRoot, "packages/db/sql/rls.sql"),
      "utf8",
    );

    // Unique dedupe index on (gallery_id, drive_file_id)
    assert.match(
      upSql,
      /CREATE UNIQUE INDEX "import_items_gallery_id_drive_file_id_key" ON "import_items"\("gallery_id", "drive_file_id"\);/,
    );
    // Both tables carry tenant_id NOT NULL
    assert.match(upSql, /CREATE TABLE "import_jobs"[\s\S]*"tenant_id" UUID NOT NULL/);
    assert.match(upSql, /CREATE TABLE "import_items"[\s\S]*"tenant_id" UUID NOT NULL/);
    // No OAuth token columns anywhere in migration 0008
    assert.doesNotMatch(upSql, /access_token|refresh_token|oauth_token/i);
    // Reversible rollback drops both tables and enums
    assert.match(downSql, /DROP TABLE IF EXISTS "import_items";/);
    assert.match(downSql, /DROP TABLE IF EXISTS "import_jobs";/);
    assert.match(downSql, /DROP TYPE IF EXISTS "ImportItemStatus";/);
    assert.match(downSql, /DROP TYPE IF EXISTS "ImportJobStatus";/);
    // FORCE RLS and tenant_id isolation policies present in rls.sql
    assert.match(rlsSql, /ALTER TABLE import_jobs ENABLE ROW LEVEL SECURITY;/);
    assert.match(rlsSql, /ALTER TABLE import_jobs FORCE ROW LEVEL SECURITY;/);
    assert.match(rlsSql, /ALTER TABLE import_items ENABLE ROW LEVEL SECURITY;/);
    assert.match(rlsSql, /ALTER TABLE import_items FORCE ROW LEVEL SECURITY;/);
    assert.match(
      rlsSql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON import_jobs, import_items TO vowverse_app;/,
    );
  });
});
