import {
  createHash,
  createHmac,
  createSign,
  timingSafeEqual,
} from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AllowedPhotoMime, PhotoVariantKind } from "@vowverse/contracts";
import { extensionForMime } from "@vowverse/workers";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_KEY_RE = /^[a-z0-9][a-z0-9/_.-]{2,260}$/i;

export type StorageBucketKind = "raw" | "public";

export interface SignedUploadTarget {
  url: string;
  method: "PUT";
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface StorageObjectHead {
  exists: boolean;
  size: number;
}

export interface MediaStorageAdapter {
  readonly provider: "local" | "gcs";
  signUploadUrl(input: {
    key: string;
    mime: AllowedPhotoMime;
    contentLength: number;
    ttlSeconds: number;
  }): Promise<SignedUploadTarget>;
  signReadUrl(input: {
    bucket: StorageBucketKind;
    key: string;
    ttlSeconds: number;
  }): Promise<string>;
  headObject(bucket: StorageBucketKind, key: string): Promise<StorageObjectHead>;
  readObject(bucket: StorageBucketKind, key: string): Promise<Buffer>;
  writeObject(
    bucket: StorageBucketKind,
    key: string,
    bytes: Buffer,
    contentType: string,
  ): Promise<void>;
  deleteObject(bucket: StorageBucketKind, key: string): Promise<void>;
  verifyLocalToken?(input: {
    action: "upload" | "read";
    bucket: StorageBucketKind;
    key: string;
    exp: number;
    sig: string;
    mime?: string;
    maxBytes?: number;
  }): boolean;
}

export function assertValidStorageKey(key: string): string {
  if (
    !SAFE_KEY_RE.test(key) ||
    key.includes("..") ||
    key.startsWith("/") ||
    key.includes("\\")
  ) {
    throw new Error("Invalid storage object key");
  }
  return key;
}

/**
 * Always namespace raw uploads under the tenant + gallery UUID prefix so
 * storage keys can never collide or escape tenant isolation boundaries.
 */
export function buildRawPhotoKey(input: {
  tenantId: string;
  galleryId: string;
  photoId: string;
  mime: AllowedPhotoMime;
}): string {
  if (
    !UUID_RE.test(input.tenantId) ||
    !UUID_RE.test(input.galleryId) ||
    !UUID_RE.test(input.photoId)
  ) {
    throw new Error("Invalid UUID for storage key");
  }
  const ext = extensionForMime(input.mime);
  return `tenants/${input.tenantId}/galleries/${input.galleryId}/raw/${input.photoId}.${ext}`;
}

export function buildVariantPhotoKey(input: {
  tenantId: string;
  galleryId: string;
  photoId: string;
  kind: PhotoVariantKind;
}): string {
  if (
    !UUID_RE.test(input.tenantId) ||
    !UUID_RE.test(input.galleryId) ||
    !UUID_RE.test(input.photoId)
  ) {
    throw new Error("Invalid UUID for variant storage key");
  }
  return `tenants/${input.tenantId}/galleries/${input.galleryId}/variants/${input.photoId}/${input.kind}.webp`;
}

export function sanitizeFilename(raw: string): string {
  const base = path.posix.basename(raw.replace(/\\/g, "/")).trim();
  const cleaned = base.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 180);
  return cleaned.length > 0 ? cleaned : "photo.jpg";
}

/**
 * Local filesystem adapter for dev/CI/self-hosted deployments.
 * Enforces strict path confinement (`resolved.startsWith(baseDir + path.sep)`)
 * and HMAC-signed short-lived upload/read tokens so browser uploads still go
 * straight to a dedicated presigned PUT endpoint without JSON wrapping.
 */
export class LocalStorageAdapter implements MediaStorageAdapter {
  public readonly provider = "local" as const;
  private readonly baseDir: string;

  constructor(
    baseDir: string,
    private readonly signingSecret: string,
    private readonly publicApiBaseUrl: string,
  ) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveSafePath(bucket: StorageBucketKind, key: string): string {
    assertValidStorageKey(key);
    const bucketRoot = path.resolve(this.baseDir, bucket);
    const target = path.resolve(bucketRoot, key);
    if (!target.startsWith(bucketRoot + path.sep)) {
      throw new Error("Storage path escapes bucket boundary");
    }
    return target;
  }

  private computeTokenSig(
    action: "upload" | "read",
    bucket: StorageBucketKind,
    key: string,
    exp: number,
    mime = "",
    maxBytes = 0,
  ): string {
    return createHmac("sha256", this.signingSecret)
      .update(`${action}|${bucket}|${key}|${exp}|${mime}|${maxBytes}`)
      .digest("base64url");
  }

  verifyLocalToken(input: {
    action: "upload" | "read";
    bucket: StorageBucketKind;
    key: string;
    exp: number;
    sig: string;
    mime?: string;
    maxBytes?: number;
  }): boolean {
    if (!Number.isInteger(input.exp) || input.exp * 1000 <= Date.now()) {
      return false;
    }
    try {
      assertValidStorageKey(input.key);
    } catch {
      return false;
    }
    const expected = this.computeTokenSig(
      input.action,
      input.bucket,
      input.key,
      input.exp,
      input.mime ?? "",
      input.maxBytes ?? 0,
    );
    const a = Buffer.from(input.sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  async signUploadUrl(input: {
    key: string;
    mime: AllowedPhotoMime;
    contentLength: number;
    ttlSeconds: number;
  }): Promise<SignedUploadTarget> {
    assertValidStorageKey(input.key);
    const exp = Math.floor(Date.now() / 1000) + input.ttlSeconds;
    const sig = this.computeTokenSig(
      "upload",
      "raw",
      input.key,
      exp,
      input.mime,
      input.contentLength,
    );
    const params = new URLSearchParams({
      key: input.key,
      exp: String(exp),
      mime: input.mime,
      maxBytes: String(input.contentLength),
      sig,
    });
    const base = this.publicApiBaseUrl.replace(/\/+$/, "");
    return {
      url: `${base}/v1/storage/upload?${params.toString()}`,
      method: "PUT",
      headers: {
        "content-type": input.mime,
      },
      expiresAt: new Date(exp * 1000),
    };
  }

  async signReadUrl(input: {
    bucket: StorageBucketKind;
    key: string;
    ttlSeconds: number;
  }): Promise<string> {
    assertValidStorageKey(input.key);
    const exp = Math.floor(Date.now() / 1000) + input.ttlSeconds;
    const sig = this.computeTokenSig("read", input.bucket, input.key, exp);
    const params = new URLSearchParams({
      bucket: input.bucket,
      key: input.key,
      exp: String(exp),
      sig,
    });
    const base = this.publicApiBaseUrl.replace(/\/+$/, "");
    return `${base}/v1/storage/media?${params.toString()}`;
  }

  async headObject(
    bucket: StorageBucketKind,
    key: string,
  ): Promise<StorageObjectHead> {
    const filePath = this.resolveSafePath(bucket, key);
    try {
      const s = await stat(filePath);
      return { exists: s.isFile(), size: s.size };
    } catch {
      return { exists: false, size: 0 };
    }
  }

  async readObject(bucket: StorageBucketKind, key: string): Promise<Buffer> {
    const filePath = this.resolveSafePath(bucket, key);
    return readFile(filePath);
  }

  async writeObject(
    bucket: StorageBucketKind,
    key: string,
    bytes: Buffer,
    _contentType: string,
  ): Promise<void> {
    const filePath = this.resolveSafePath(bucket, key);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, bytes);
  }

  async deleteObject(bucket: StorageBucketKind, key: string): Promise<void> {
    const filePath = this.resolveSafePath(bucket, key);
    await rm(filePath, { force: true });
  }
}

export interface GcsAdapterConfig {
  rawBucket: string;
  publicBucket: string;
  clientEmail: string;
  privateKeyPem: string;
  mediaCdnUrl?: string;
}

function encodeGcsPath(objectKey: string): string {
  return objectKey
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Pure Node.js crypto GCS V4 Signed URL implementation (GOOG4-RSA-SHA256)
 * for direct browser-to-GCS uploads and short-lived private media reads.
 */
export function createGcsV4SignedUrl(input: {
  method: "GET" | "PUT" | "HEAD" | "DELETE";
  bucket: string;
  key: string;
  clientEmail: string;
  privateKeyPem: string;
  expiresSeconds: number;
  contentType?: string;
  now?: Date;
}): { url: string; expiresAt: Date } {
  assertValidStorageKey(input.key);
  const now = input.now ?? new Date();
  const datestamp = now.toISOString().slice(0, 10).replace(/-/g, "");
  const amzDate =
    now
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "Z");

  const host = "storage.googleapis.com";
  const canonicalUri = `/${encodeURIComponent(input.bucket)}/${encodeGcsPath(input.key)}`;
  const credentialScope = `${datestamp}/auto/storage/goog4_request`;
  const credential = `${input.clientEmail}/${credentialScope}`;

  const headersToSign: Array<[string, string]> = [["host", host]];
  if (input.contentType) {
    headersToSign.push(["content-type", input.contentType]);
  }
  headersToSign.sort((a, b) => a[0].localeCompare(b[0]));

  const signedHeaders = headersToSign.map(([k]) => k).join(";");
  const canonicalHeaders = headersToSign
    .map(([k, v]) => `${k}:${v}\n`)
    .join("");

  const queryParams: Array<[string, string]> = [
    ["X-Goog-Algorithm", "GOOG4-RSA-SHA256"],
    ["X-Goog-Credential", credential],
    ["X-Goog-Date", amzDate],
    ["X-Goog-Expires", String(Math.min(604_800, Math.max(60, input.expiresSeconds)))],
    ["X-Goog-SignedHeaders", signedHeaders],
  ];
  queryParams.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

  const canonicalRequest = [
    input.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const hashedRequest = createHash("sha256")
    .update(canonicalRequest)
    .digest("hex");

  const stringToSign = [
    "GOOG4-RSA-SHA256",
    amzDate,
    credentialScope,
    hashedRequest,
  ].join("\n");

  const signer = createSign("RSA-SHA256");
  signer.update(stringToSign);
  const signature = signer.sign(input.privateKeyPem.replace(/\\n/g, "\n"), "hex");

  return {
    url: `https://${host}${canonicalUri}?${canonicalQuery}&X-Goog-Signature=${signature}`,
    expiresAt: new Date(now.getTime() + input.expiresSeconds * 1000),
  };
}

/**
 * Production GCS storage adapter using V4 signed URLs for browser uploads,
 * server-side reads/writes, and short-lived private media delivery.
 */
export class GcsStorageAdapter implements MediaStorageAdapter {
  public readonly provider = "gcs" as const;

  constructor(private readonly cfg: GcsAdapterConfig) {}

  private bucketName(bucket: StorageBucketKind): string {
    return bucket === "raw" ? this.cfg.rawBucket : this.cfg.publicBucket;
  }

  async signUploadUrl(input: {
    key: string;
    mime: AllowedPhotoMime;
    contentLength: number;
    ttlSeconds: number;
  }): Promise<SignedUploadTarget> {
    const signed = createGcsV4SignedUrl({
      method: "PUT",
      bucket: this.cfg.rawBucket,
      key: input.key,
      clientEmail: this.cfg.clientEmail,
      privateKeyPem: this.cfg.privateKeyPem,
      expiresSeconds: input.ttlSeconds,
      contentType: input.mime,
    });
    return {
      url: signed.url,
      method: "PUT",
      headers: {
        "content-type": input.mime,
      },
      expiresAt: signed.expiresAt,
    };
  }

  async signReadUrl(input: {
    bucket: StorageBucketKind;
    key: string;
    ttlSeconds: number;
  }): Promise<string> {
    const signed = createGcsV4SignedUrl({
      method: "GET",
      bucket: this.bucketName(input.bucket),
      key: input.key,
      clientEmail: this.cfg.clientEmail,
      privateKeyPem: this.cfg.privateKeyPem,
      expiresSeconds: input.ttlSeconds,
    });
    return signed.url;
  }

  async headObject(
    bucket: StorageBucketKind,
    key: string,
  ): Promise<StorageObjectHead> {
    const signed = createGcsV4SignedUrl({
      method: "HEAD",
      bucket: this.bucketName(bucket),
      key,
      clientEmail: this.cfg.clientEmail,
      privateKeyPem: this.cfg.privateKeyPem,
      expiresSeconds: 120,
    });
    const res = await fetch(signed.url, { method: "HEAD" });
    if (!res.ok) return { exists: false, size: 0 };
    const len = Number.parseInt(res.headers.get("content-length") ?? "0", 10);
    return { exists: true, size: Number.isFinite(len) ? len : 0 };
  }

  async readObject(bucket: StorageBucketKind, key: string): Promise<Buffer> {
    const url = await this.signReadUrl({ bucket, key, ttlSeconds: 120 });
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`GCS read failed with status ${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async writeObject(
    bucket: StorageBucketKind,
    key: string,
    bytes: Buffer,
    contentType: string,
  ): Promise<void> {
    const signed = createGcsV4SignedUrl({
      method: "PUT",
      bucket: this.bucketName(bucket),
      key,
      clientEmail: this.cfg.clientEmail,
      privateKeyPem: this.cfg.privateKeyPem,
      expiresSeconds: 120,
      contentType,
    });
    const res = await fetch(signed.url, {
      method: "PUT",
      headers: { "content-type": contentType },
      body: new Uint8Array(bytes),
    });
    if (!res.ok) {
      throw new Error(`GCS write failed with status ${res.status}`);
    }
  }

  async deleteObject(bucket: StorageBucketKind, key: string): Promise<void> {
    const signed = createGcsV4SignedUrl({
      method: "DELETE",
      bucket: this.bucketName(bucket),
      key,
      clientEmail: this.cfg.clientEmail,
      privateKeyPem: this.cfg.privateKeyPem,
      expiresSeconds: 120,
    });
    await fetch(signed.url, { method: "DELETE" });
  }
}
