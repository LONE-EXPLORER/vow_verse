import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

export function generateOtpCode(): string {
  return String(randomInt(100_000, 1_000_000));
}

export function hashOtpCode(email: string, code: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`${email.trim().toLowerCase()}:${code.trim()}`)
    .digest("hex");
}

export function verifyOtpCode(
  email: string,
  code: string,
  expectedHash: string,
  secret: string,
): boolean {
  const actual = Buffer.from(hashOtpCode(email, code, secret), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length === 0 || actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generateRsvpEditToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashRsvpEditToken(token: string): string {
  return createHash("sha256").update(token.trim()).digest("hex");
}

export function normalizeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

  const suffix = randomBytes(3).toString("hex");
  if (cleaned.length < 3) {
    return `wedding-${suffix}`;
  }
  return `${cleaned}-${suffix}`.slice(0, 50).replace(/-+$/, "");
}

/** Generate a high-entropy unguessable gallery slug (>= 96 bits of entropy). */
export function generateUnguessableGallerySlug(title?: string): string {
  const prefix = (title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20);
  const entropy = randomBytes(12).toString("hex");
  return prefix.length >= 2 ? `${prefix}-${entropy}` : `gal-${entropy}`;
}

/** Hash a gallery access password with per-password random salt via scrypt. */
export function hashGalleryPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 32).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

/** Constant-time verification of a gallery access password. */
export function verifyGalleryPassword(
  password: string,
  storedHash: string,
): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = scryptSync(password, salt, 32);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

/** Issue a short-lived HMAC-signed gallery unlock token scoped to a gallery ID. */
export function signGalleryAccessToken(
  galleryId: string,
  secret: string,
  ttlSeconds = 60 * 60 * 4,
): { token: string; expiresAt: Date } {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${galleryId}.${exp}`;
  const sig = createHmac("sha256", secret)
    .update(`gallery-access:${payload}`)
    .digest("base64url");
  return {
    token: `${payload}.${sig}`,
    expiresAt: new Date(exp * 1000),
  };
}

/** Verify a gallery unlock token in constant time and check expiry. */
export function verifyGalleryAccessToken(
  token: string,
  expectedGalleryId: string,
  secret: string,
): boolean {
  const parts = token.trim().split(".");
  if (parts.length !== 3) return false;
  const [galleryId, expRaw, sig] = parts;
  if (!galleryId || !expRaw || !sig || galleryId !== expectedGalleryId) {
    return false;
  }
  const exp = Number.parseInt(expRaw, 10);
  if (!Number.isInteger(exp) || exp * 1000 <= Date.now()) {
    return false;
  }
  const expectedSig = createHmac("sha256", secret)
    .update(`gallery-access:${galleryId}.${expRaw}`)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

