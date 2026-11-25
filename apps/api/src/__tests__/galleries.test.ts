import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import sharp from "sharp";
import { buildApp } from "../app";
import { loadConfig } from "../config";
import { LocalStorageAdapter, createGcsV4SignedUrl } from "../storage";
import { InMemoryRlsStore } from "./memory-rls-store";

const tempStorageDir = mkdtempSync(path.join(os.tmpdir(), "vowverse-p4-test-"));

after(() => {
  rmSync(tempStorageDir, { recursive: true, force: true });
});

function sampleSite(slug: string) {
  return {
    schemaVersion: 1 as const,
    slug,
    template: "royal-heritage" as const,
    theme: "traditional-indian" as const,
    locale: "en" as const,
    bride: { firstName: "Meera" },
    groom: { firstName: "Kabir" },
    events: [
      {
        id: "ev1",
        name: "Wedding",
        startsAt: "2027-02-14T19:00:00+05:30",
        venue: "Taj Lake Palace, Udaipur",
      },
    ],
    sections: [{ kind: "opening" as const, invocation: "Shubh Vivah" }],
  };
}

async function setup() {
  const store = new InMemoryRlsStore();
  const codes = new Map<string, string>();
  const config = loadConfig({
    SESSION_SECRET: "test-secret-with-at-least-thirty-two-characters!",
    CORS_ORIGINS: "http://localhost:3000",
    LOCAL_STORAGE_DIR: tempStorageDir,
    NEXT_PUBLIC_API_URL: "http://localhost:8080",
    MAX_PHOTOS_PER_GALLERY: "5",
  });
  const storage = new LocalStorageAdapter(
    tempStorageDir,
    config.sessionSecret,
    config.storage.publicApiBaseUrl,
  );
  const app = await buildApp({
    config,
    authRepo: store,
    siteRepo: store,
    rsvpRepo: store,
    memberRepo: store,
    galleryRepo: store.galleryRepo(),
    storage,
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

  return { app, store, signIn };
}

describe("P4 Photographer Galleries, Uploads, Processing & Proofing", () => {
  it("runs full presigned upload -> magic-byte check -> sharp WebP derivatives -> password-protected public gallery -> client proofing -> CSV export", async () => {
    const { app, signIn } = await setup();
    const ownerCookie = await signIn("studio@vowverse.test");

    // Create site
    const siteRes = await app.inject({
      method: "POST",
      url: "/v1/sites",
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { document: sampleSite("meera-kabir-gallery") },
    });
    assert.equal(siteRes.statusCode, 201);
    const siteId = siteRes.json().site.id as string;

    // Create password-protected watermarked gallery with unguessable slug
    const galRes = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteId}/galleries`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: {
        title: "Sangeet & Pheras",
        password: "golden-hour-2027",
        watermarkText: "Studio Proof",
      },
    });
    assert.equal(galRes.statusCode, 201);
    const gallery = galRes.json().gallery;
    assert.equal(gallery.hasPassword, true);
    assert.ok(gallery.slug.length >= 20, "default slug should be unguessable");

    // Generate a real JPEG photo
    const jpegBytes = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: "#b85d19" },
    })
      .jpeg({ quality: 85 })
      .toBuffer();

    // Step 2: Request presigned upload URL
    const reqUp = await app.inject({
      method: "POST",
      url: `/v1/galleries/${gallery.id}/uploads`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: {
        filename: "IMG_1042.JPG",
        size: jpegBytes.length,
        mime: "image/jpeg",
      },
    });
    assert.equal(reqUp.statusCode, 201);
    const { photo: pendingPhoto, uploadUrl } = reqUp.json();
    assert.equal(pendingPhoto.status, "pending");

    // Upload raw bytes directly to signed URL
    const parsedUploadUrl = new URL(uploadUrl);
    const putRes = await app.inject({
      method: "PUT",
      url: `${parsedUploadUrl.pathname}${parsedUploadUrl.search}`,
      headers: { "content-type": "image/jpeg" },
      payload: jpegBytes,
    });
    assert.equal(putRes.statusCode, 200);

    // Step 2 + 4: Complete upload -> triggers magic-byte check & sharp derivatives
    const completeRes = await app.inject({
      method: "POST",
      url: `/v1/uploads/${pendingPhoto.id}/complete`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
    });
    assert.equal(completeRes.statusCode, 200);
    const readyPhoto = completeRes.json().photo;
    assert.equal(readyPhoto.status, "ready");
    assert.equal(readyPhoto.width, 1200);
    assert.equal(readyPhoto.height, 800);
    assert.equal(readyPhoto.variants.length, 3); // thumb, web, watermarked

    // Verify signed media URL serves real WebP image bytes
    const thumbVariant = readyPhoto.variants.find((v: any) => v.kind === "thumb");
    const mediaUrl = new URL(thumbVariant.url);
    const mediaRes = await app.inject({
      method: "GET",
      url: `${mediaUrl.pathname}${mediaUrl.search}`,
    });
    assert.equal(mediaRes.statusCode, 200);
    assert.equal(mediaRes.headers["content-type"], "image/webp");
    assert.equal(mediaRes.headers["x-content-type-options"], "nosniff");

    // Step 5 & 6: Locked public gallery does not leak photos before password unlock
    const lockedRes = await app.inject({
      method: "GET",
      url: `/v1/public/galleries/${gallery.slug}`,
    });
    assert.equal(lockedRes.statusCode, 200);
    assert.equal(lockedRes.json().requiresPassword, true);
    assert.equal(lockedRes.json().unlocked, false);
    assert.deepEqual(lockedRes.json().photos, []);

    // Wrong password rejected
    const badUnlock = await app.inject({
      method: "POST",
      url: `/v1/public/galleries/${gallery.slug}/unlock`,
      payload: { password: "wrong-password" },
    });
    assert.equal(badUnlock.statusCode, 403);

    // Correct password issues gallery access token
    const goodUnlock = await app.inject({
      method: "POST",
      url: `/v1/public/galleries/${gallery.slug}/unlock`,
      payload: { password: "golden-hour-2027" },
    });
    assert.equal(goodUnlock.statusCode, 200);
    const { token } = goodUnlock.json();
    assert.ok(typeof token === "string" && token.length > 20);

    // Unlocked gallery returns ready photos (with watermarked instead of clean web)
    const unlockedRes = await app.inject({
      method: "GET",
      url: `/v1/public/galleries/${gallery.slug}`,
      headers: { "x-gallery-token": token },
    });
    assert.equal(unlockedRes.statusCode, 200);
    assert.equal(unlockedRes.json().unlocked, true);
    assert.equal(unlockedRes.json().photos.length, 1);
    const publicKinds = unlockedRes.json().photos[0].variants.map((v: any) => v.kind);
    assert.ok(publicKinds.includes("thumb"));
    assert.ok(publicKinds.includes("watermarked"));
    assert.ok(!publicKinds.includes("web"));

    // Client submits proofing selection with formula-injection payload in note
    const selRes = await app.inject({
      method: "POST",
      url: `/v1/public/galleries/${gallery.slug}/selections`,
      headers: { "x-gallery-token": token },
      payload: {
        clientIdentity: "meera@example.com",
        clientName: "Meera",
        items: [{ photoId: readyPhoto.id, note: "=HYPERLINK(\"http://evil\")" }],
        finalize: true,
      },
    });
    assert.equal(selRes.statusCode, 201);
    assert.equal(selRes.json().count, 1);

    // Photographer exports CSV with formula injection neutralized
    const csvRes = await app.inject({
      method: "GET",
      url: `/v1/galleries/${gallery.id}/selections.csv`,
      headers: { cookie: ownerCookie },
    });
    assert.equal(csvRes.statusCode, 200);
    assert.match(csvRes.body, /IMG_1042\.JPG/);
    assert.match(csvRes.body, /"'=HYPERLINK/);
  });

  it("blocks spoofed non-image uploads via magic-byte check, enforces RBAC & cross-tenant isolation, and cleans up abandoned pending uploads", async () => {
    const { app, signIn } = await setup();
    const ownerCookie = await signIn("tenant-a@vowverse.test");
    const otherTenantCookie = await signIn("tenant-b@vowverse.test");

    // Invite a Viewer to Tenant A
    const inviteRes = await app.inject({
      method: "POST",
      url: "/v1/members/invite",
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { email: "viewer-a@vowverse.test", role: "viewer" },
    });
    assert.equal(inviteRes.statusCode, 201);
    const viewerCookie = await signIn("viewer-a@vowverse.test");

    const siteRes = await app.inject({
      method: "POST",
      url: "/v1/sites",
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { document: sampleSite("tenant-a-site") },
    });
    const siteId = siteRes.json().site.id as string;

    // Viewer cannot create a gallery
    const viewerCreate = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteId}/galleries`,
      headers: { origin: "http://localhost:3000", cookie: viewerCookie },
      payload: { title: "Forbidden Gallery" },
    });
    assert.equal(viewerCreate.statusCode, 403);

    // Owner creates gallery
    const galRes = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteId}/galleries`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { title: "Haldi Morning" },
    });
    assert.equal(galRes.statusCode, 201);
    const galleryId = galRes.json().gallery.id as string;

    // Cross-tenant isolation: Tenant B cannot read or upload into Tenant A's gallery
    const crossRead = await app.inject({
      method: "GET",
      url: `/v1/galleries/${galleryId}`,
      headers: { cookie: otherTenantCookie },
    });
    assert.equal(crossRead.statusCode, 404);

    const crossUpload = await app.inject({
      method: "POST",
      url: `/v1/galleries/${galleryId}/uploads`,
      headers: { origin: "http://localhost:3000", cookie: otherTenantCookie },
      payload: { filename: "hijack.jpg", size: 128, mime: "image/jpeg" },
    });
    assert.equal(crossUpload.statusCode, 404);

    // Viewer cannot access selections CSV PII
    const viewerSel = await app.inject({
      method: "GET",
      url: `/v1/galleries/${galleryId}/selections.csv`,
      headers: { cookie: viewerCookie },
    });
    assert.equal(viewerSel.statusCode, 403);

    // Upload spoofed SVG disguised as image/jpeg -> rejected with 422 on /complete
    const spoofBytes = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
    const reqSpoof = await app.inject({
      method: "POST",
      url: `/v1/galleries/${galleryId}/uploads`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { filename: "evil.jpg", size: spoofBytes.length, mime: "image/jpeg" },
    });
    const { photo: spoofPhoto, uploadUrl } = reqSpoof.json();
    const parsedUrl = new URL(uploadUrl);
    await app.inject({
      method: "PUT",
      url: `${parsedUrl.pathname}${parsedUrl.search}`,
      headers: { "content-type": "image/jpeg" },
      payload: spoofBytes,
    });

    const completeSpoof = await app.inject({
      method: "POST",
      url: `/v1/uploads/${spoofPhoto.id}/complete`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
    });
    assert.equal(completeSpoof.statusCode, 422);
    assert.equal(completeSpoof.json().error, "invalid_image_signature");
    assert.equal(completeSpoof.json().photo.status, "failed");

    // Abandoned pending upload cleanup
    await app.inject({
      method: "POST",
      url: `/v1/galleries/${galleryId}/uploads`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { filename: "abandoned.jpg", size: 2048, mime: "image/jpeg" },
    });
    // Wait 5ms so createdAt < now when olderThanMinutes = 0
    await new Promise((r) => setTimeout(r, 10));
    const cleanupRes = await app.inject({
      method: "POST",
      url: `/v1/galleries/${galleryId}/cleanup-pending`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { olderThanMinutes: 0 },
    });
    assert.equal(cleanupRes.statusCode, 200);
    assert.equal(cleanupRes.json().removedCount, 1);
  });

  it("enforces gallery expiry and generates valid GCS V4 signed URLs", async () => {
    const { app, signIn } = await setup();
    const ownerCookie = await signIn("expiry@vowverse.test");

    const siteRes = await app.inject({
      method: "POST",
      url: "/v1/sites",
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { document: sampleSite("expiry-test-site") },
    });
    const siteId = siteRes.json().site.id as string;

    const expiredAt = new Date(Date.now() - 60_000).toISOString();
    const galRes = await app.inject({
      method: "POST",
      url: `/v1/sites/${siteId}/galleries`,
      headers: { origin: "http://localhost:3000", cookie: ownerCookie },
      payload: { title: "Expired Album", expiresAt: expiredAt },
    });
    assert.equal(galRes.statusCode, 201);
    const slug = galRes.json().gallery.slug;

    const pubRes = await app.inject({
      method: "GET",
      url: `/v1/public/galleries/${slug}`,
    });
    assert.equal(pubRes.statusCode, 404);

    // Verify pure-Node GCS V4 signed URL generation with an ephemeral RSA key
    const { generateKeyPairSync } = await import("node:crypto");
    const rsa = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const signed = createGcsV4SignedUrl({
      method: "PUT",
      bucket: "vowverse-uploads-raw",
      key: "tenants/00000000-0000-4000-8000-000000000001/galleries/00000000-0000-4000-8000-000000000002/raw/00000000-0000-4000-8000-000000000003.jpg",
      clientEmail: "uploader@test-project.iam.gserviceaccount.com",
      privateKeyPem: rsa.privateKey,
      expiresSeconds: 900,
      contentType: "image/jpeg",
    });
    assert.ok(signed.url.startsWith("https://storage.googleapis.com/vowverse-uploads-raw/"));
    assert.match(signed.url, /X-Goog-Algorithm=GOOG4-RSA-SHA256/);
    assert.match(signed.url, /X-Goog-Signature=[0-9a-f]+/);
  });
});
