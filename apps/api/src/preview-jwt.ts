import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";
import { MAX_PREVIEW_TTL_SECONDS, SlugSchema } from "@vowverse/contracts";

const PREVIEW_AUDIENCE = "vowverse:preview";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PreviewKeyPair {
  privateKey: KeyObject;
  publicKey: KeyObject;
}

export interface PreviewTokenPayload {
  siteId: string;
  versionId: string;
  slug: string;
  ttlSeconds?: number;
}

export interface VerifiedPreviewToken {
  siteId: string;
  versionId: string;
  slug: string;
  iat: number;
  exp: number;
}

type SupportedAlg = "EdDSA" | "ES256" | "RS256";

function normalizePem(raw: string): string {
  return raw.replace(/\\n/g, "\n").trim();
}

function algForKey(key: KeyObject): SupportedAlg {
  switch (key.asymmetricKeyType) {
    case "ed25519":
      return "EdDSA";
    case "ec":
      return "ES256";
    case "rsa":
      return "RS256";
    default:
      throw new Error(
        `Unsupported PREVIEW_JWT key type: ${key.asymmetricKeyType ?? "unknown"} (expected ed25519, ec, or rsa)`,
      );
  }
}

function signBytes(alg: SupportedAlg, data: Buffer, privateKey: KeyObject): Buffer {
  switch (alg) {
    case "EdDSA":
      return cryptoSign(null, data, privateKey);
    case "ES256":
      return cryptoSign("sha256", data, {
        key: privateKey,
        dsaEncoding: "ieee-p1363",
      });
    case "RS256":
      return cryptoSign("sha256", data, privateKey);
  }
}

function verifyBytes(
  alg: SupportedAlg,
  data: Buffer,
  signature: Buffer,
  publicKey: KeyObject,
): boolean {
  switch (alg) {
    case "EdDSA":
      return cryptoVerify(null, data, publicKey, signature);
    case "ES256":
      return cryptoVerify(
        "sha256",
        data,
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        signature,
      );
    case "RS256":
      return cryptoVerify("sha256", data, publicKey, signature);
  }
}

function base64UrlEncodeJson(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

function base64UrlDecodeJson(part: string): unknown {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) return null;
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * Parse and self-test PEM-encoded PREVIEW_JWT_PRIVATE_KEY / PREVIEW_JWT_PUBLIC_KEY.
 * Fails fast if either key is malformed, uses an unsupported type, or does not match.
 */
export function loadPreviewKeyPair(
  privatePem: string,
  publicPem: string,
): PreviewKeyPair {
  let privateKey: KeyObject;
  let publicKey: KeyObject;
  try {
    privateKey = createPrivateKey(normalizePem(privatePem));
    publicKey = createPublicKey(normalizePem(publicPem));
  } catch (err) {
    throw new Error(
      `Invalid PREVIEW_JWT_PRIVATE_KEY or PREVIEW_JWT_PUBLIC_KEY: ${(err as Error).message}`,
    );
  }

  const privAlg = algForKey(privateKey);
  const pubAlg = algForKey(publicKey);
  if (privAlg !== pubAlg) {
    throw new Error("PREVIEW_JWT_PRIVATE_KEY and PREVIEW_JWT_PUBLIC_KEY algorithms do not match");
  }

  const probe = Buffer.from("vowverse-preview-key-check", "utf8");
  const sig = signBytes(privAlg, probe, privateKey);
  if (!verifyBytes(pubAlg, probe, sig, publicKey)) {
    throw new Error("PREVIEW_JWT_PRIVATE_KEY and PREVIEW_JWT_PUBLIC_KEY do not form a matching keypair");
  }

  return { privateKey, publicKey };
}

/** Generate an ephemeral in-memory Ed25519 keypair for local dev/test. */
export function generateEphemeralPreviewKeyPair(): PreviewKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { privateKey, publicKey };
}

/**
 * Sign a short-lived preview JWT scoped to a single site & frozen preview version.
 * Expiry is strictly capped at 24 hours (86400 seconds).
 */
export function signPreviewToken(
  payload: PreviewTokenPayload,
  privateKey: KeyObject,
  nowMs: number = Date.now(),
): { token: string; expiresAt: Date } {
  const ttlSeconds = payload.ttlSeconds ?? MAX_PREVIEW_TTL_SECONDS;
  if (
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds < 60 ||
    ttlSeconds > MAX_PREVIEW_TTL_SECONDS
  ) {
    throw new Error(
      `Preview TTL must be between 60 and ${MAX_PREVIEW_TTL_SECONDS} seconds`,
    );
  }
  if (!UUID_RE.test(payload.siteId) || !UUID_RE.test(payload.versionId)) {
    throw new Error("Invalid siteId or versionId for preview token");
  }
  if (!SlugSchema.safeParse(payload.slug).success) {
    throw new Error("Invalid slug for preview token");
  }

  const alg = algForKey(privateKey);
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + ttlSeconds;

  const headerPart = base64UrlEncodeJson({ alg, typ: "JWT" });
  const payloadPart = base64UrlEncodeJson({
    aud: PREVIEW_AUDIENCE,
    sub: payload.siteId,
    ver: payload.versionId,
    slug: payload.slug,
    iat,
    exp,
  });

  const signingInput = `${headerPart}.${payloadPart}`;
  const signature = signBytes(alg, Buffer.from(signingInput, "utf8"), privateKey);
  const token = `${signingInput}.${signature.toString("base64url")}`;
  return { token, expiresAt: new Date(exp * 1000) };
}

/**
 * Verify a preview JWT against the configured public key and requested slug.
 * Rejects tampered signatures, algorithm mismatches, expired tokens, >24h lifetimes,
 * and tokens minted for a different slug.
 */
export function verifyPreviewToken(
  token: string,
  publicKey: KeyObject,
  expectedSlug: string,
  nowMs: number = Date.now(),
): VerifiedPreviewToken | null {
  if (typeof token !== "string" || token.length < 20 || token.length > 4096) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, sigPart] = parts;
  if (!headerPart || !payloadPart || !sigPart) return null;

  const header = base64UrlDecodeJson(headerPart);
  if (!header || typeof header !== "object") return null;
  const expectedAlg = algForKey(publicKey);
  if (
    (header as Record<string, unknown>).typ !== "JWT" ||
    (header as Record<string, unknown>).alg !== expectedAlg
  ) {
    return null;
  }

  if (!/^[A-Za-z0-9_-]+$/.test(sigPart)) return null;
  const sigBytes = Buffer.from(sigPart, "base64url");
  const signingInput = Buffer.from(`${headerPart}.${payloadPart}`, "utf8");

  let sigValid = false;
  try {
    sigValid = verifyBytes(expectedAlg, signingInput, sigBytes, publicKey);
  } catch {
    return null;
  }
  if (!sigValid) return null;

  const claims = base64UrlDecodeJson(payloadPart);
  if (!claims || typeof claims !== "object") return null;
  const c = claims as Record<string, unknown>;

  if (c.aud !== PREVIEW_AUDIENCE) return null;
  if (typeof c.sub !== "string" || !UUID_RE.test(c.sub)) return null;
  if (typeof c.ver !== "string" || !UUID_RE.test(c.ver)) return null;
  if (typeof c.slug !== "string" || c.slug !== expectedSlug) return null;
  if (typeof c.iat !== "number" || typeof c.exp !== "number") return null;
  if (!Number.isFinite(c.iat) || !Number.isFinite(c.exp)) return null;

  const lifetime = c.exp - c.iat;
  if (lifetime <= 0 || lifetime > MAX_PREVIEW_TTL_SECONDS) return null;

  const nowSec = Math.floor(nowMs / 1000);
  if (nowSec >= c.exp) return null;
  if (c.iat > nowSec + 60) return null;

  return {
    siteId: c.sub,
    versionId: c.ver,
    slug: c.slug,
    iat: c.iat,
    exp: c.exp,
  };
}
