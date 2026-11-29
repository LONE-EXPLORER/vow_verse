import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { DEFAULT_MAX_PHOTOS_PER_GALLERY } from "@vowverse/contracts";
import type { CaptchaConfig } from "./captcha";
import {
  generateEphemeralPreviewKeyPair,
  loadPreviewKeyPair,
  type PreviewKeyPair,
} from "./preview-jwt";

export interface StorageConfig {
  provider: "local" | "gcs";
  localDir: string;
  publicApiBaseUrl: string;
  rawBucket?: string;
  publicBucket?: string;
  gcsClientEmail?: string;
  gcsPrivateKey?: string;
  mediaCdnUrl?: string;
  uploadUrlTtlSeconds: number;
  mediaUrlTtlSeconds: number;
  maxPhotosPerGallery: number;
  workerSharedSecret?: string;
}

export interface ApiConfig {
  port: number;
  host: string;
  sessionSecret: string;
  sessionTtlSeconds: number;
  otpTtlSeconds: number;
  otpMaxAttempts: number;
  allowedOrigins: string[];
  isProduction: boolean;
  mail: MailConfig;
  captcha: CaptchaConfig;
  trustProxy: boolean;
  /** Shared rate-limit backend. When unset, a per-process memory store is used. */
  redisUrl?: string;
  /** Asymmetric keypair for signing/verifying short-lived draft preview JWTs. */
  previewJwt: PreviewKeyPair | null;
  /** Media storage configuration (local filesystem fallback or GCS V4 signed URLs). */
  storage: StorageConfig;
}

export interface MailConfig {
  provider: "console" | "resend" | "smtp";
  resendApiKey?: string;
  smtpHost?: string;
  smtpPort?: number;
  from?: string;
}

export const MIN_PRODUCTION_SESSION_SECRET_LENGTH = 32;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const isProduction = env.NODE_ENV === "production";
  const rawPort = env.PORT ?? env.API_PORT ?? "8080";
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT/API_PORT value: ${rawPort}`);
  }

  const configuredSecret = env.SESSION_SECRET?.trim();
  let sessionSecret: string;
  if (isProduction) {
    if (!configuredSecret || configuredSecret.length < MIN_PRODUCTION_SESSION_SECRET_LENGTH) {
      throw new Error(
        `SESSION_SECRET must be set to at least ${MIN_PRODUCTION_SESSION_SECRET_LENGTH} characters in production`,
      );
    }
    sessionSecret = configuredSecret;
  } else if (configuredSecret && configuredSecret.length >= 16) {
    sessionSecret = configuredSecret;
  } else {
    console.warn("[config] SESSION_SECRET missing/short; using a random per-process secret (dev/test only)");
    sessionSecret = randomBytes(32).toString("hex");
  }

  const providerRaw = (env.MAIL_PROVIDER ?? (isProduction ? "" : "console")).trim().toLowerCase();
  if (providerRaw !== "console" && providerRaw !== "resend" && providerRaw !== "smtp") {
    throw new Error("MAIL_PROVIDER must be 'console', 'smtp' or 'resend' (required in production)");
  }
  if (isProduction && (providerRaw === "console" || providerRaw === "smtp")) {
    throw new Error("MAIL_PROVIDER=console/smtp is not allowed in production (use resend)");
  }
  const resendApiKey = env.RESEND_API_KEY?.trim() || undefined;
  const mailFrom = env.MAIL_FROM?.trim() || (providerRaw === "smtp" ? "noreply@vowverse.local" : undefined);
  const smtpHost = env.SMTP_HOST?.trim() || "localhost";
  const smtpPort = Number(env.SMTP_PORT ?? 1025);
  if (providerRaw === "smtp" && (!Number.isInteger(smtpPort) || smtpPort <= 0)) {
    throw new Error("SMTP_PORT must be a positive integer when MAIL_PROVIDER=smtp");
  }
  if (providerRaw === "resend" && (!resendApiKey || !mailFrom)) {
    throw new Error("RESEND_API_KEY and MAIL_FROM are required when MAIL_PROVIDER=resend");
  }
  const mail: MailConfig = { provider: providerRaw, resendApiKey, from: mailFrom, smtpHost, smtpPort };

  const captchaProviderRaw = (env.CAPTCHA_PROVIDER ?? "none").trim().toLowerCase();
  if (
    captchaProviderRaw !== "none" &&
    captchaProviderRaw !== "turnstile" &&
    captchaProviderRaw !== "hcaptcha"
  ) {
    throw new Error("CAPTCHA_PROVIDER must be 'none', 'turnstile', or 'hcaptcha'");
  }
  const captchaSecretKey = env.CAPTCHA_SECRET_KEY?.trim() || undefined;
  if (captchaProviderRaw !== "none" && !captchaSecretKey) {
    throw new Error(
      `CAPTCHA_SECRET_KEY is required when CAPTCHA_PROVIDER=${captchaProviderRaw}`,
    );
  }
  const captcha: CaptchaConfig = {
    provider: captchaProviderRaw,
    secretKey: captchaSecretKey,
  };

  const previewPrivatePem = env.PREVIEW_JWT_PRIVATE_KEY?.trim();
  const previewPublicPem = env.PREVIEW_JWT_PUBLIC_KEY?.trim();
  let previewJwt: PreviewKeyPair | null = null;
  if (previewPrivatePem || previewPublicPem) {
    if (!previewPrivatePem || !previewPublicPem) {
      throw new Error(
        "Both PREVIEW_JWT_PRIVATE_KEY and PREVIEW_JWT_PUBLIC_KEY must be set together",
      );
    }
    previewJwt = loadPreviewKeyPair(previewPrivatePem, previewPublicPem);
  } else if (!isProduction) {
    previewJwt = generateEphemeralPreviewKeyPair();
  }

  const rawOrigins =
    env.CORS_ORIGINS ?? env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const allowedOrigins = rawOrigins
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter((o) => o.length > 0 && o !== "*");

  const storageProviderRaw = (env.STORAGE_PROVIDER ?? "local")
    .trim()
    .toLowerCase();
  if (storageProviderRaw !== "local" && storageProviderRaw !== "gcs") {
    throw new Error("STORAGE_PROVIDER must be 'local' or 'gcs'");
  }
  const rawBucket = env.GCS_UPLOADS_RAW_BUCKET?.trim() || undefined;
  const publicBucket = env.GCS_MEDIA_PUBLIC_BUCKET?.trim() || undefined;
  const gcsClientEmail = env.GCS_CLIENT_EMAIL?.trim() || undefined;
  const gcsPrivateKey = env.GCS_PRIVATE_KEY?.trim() || undefined;
  if (
    storageProviderRaw === "gcs" &&
    (!rawBucket || !publicBucket || !gcsClientEmail || !gcsPrivateKey)
  ) {
    throw new Error(
      "GCS_UPLOADS_RAW_BUCKET, GCS_MEDIA_PUBLIC_BUCKET, GCS_CLIENT_EMAIL, and GCS_PRIVATE_KEY are required when STORAGE_PROVIDER=gcs",
    );
  }
  const uploadUrlTtlSeconds = Math.min(
    3600,
    Math.max(
      60,
      Number.parseInt(env.UPLOAD_URL_TTL_SECONDS ?? "900", 10) || 900,
    ),
  );
  const mediaUrlTtlSeconds = Math.min(
    3600,
    Math.max(
      60,
      Number.parseInt(env.MEDIA_URL_TTL_SECONDS ?? "900", 10) || 900,
    ),
  );
  const maxPhotosPerGallery = Math.min(
    5000,
    Math.max(
      1,
      Number.parseInt(
        env.MAX_PHOTOS_PER_GALLERY ?? String(DEFAULT_MAX_PHOTOS_PER_GALLERY),
        10,
      ) || DEFAULT_MAX_PHOTOS_PER_GALLERY,
    ),
  );

  const storage: StorageConfig = {
    provider: storageProviderRaw,
    localDir:
      env.LOCAL_STORAGE_DIR?.trim() ||
      path.join(os.tmpdir(), "vowverse-media"),
    publicApiBaseUrl: (
      env.NEXT_PUBLIC_API_URL ?? `http://localhost:${port || 8080}`
    )
      .trim()
      .replace(/\/+$/, ""),
    rawBucket,
    publicBucket,
    gcsClientEmail,
    gcsPrivateKey,
    mediaCdnUrl: env.MEDIA_CDN_URL?.trim() || undefined,
    uploadUrlTtlSeconds,
    mediaUrlTtlSeconds,
    maxPhotosPerGallery,
    workerSharedSecret: env.WORKER_SHARED_SECRET?.trim() || undefined,
  };

  return {
    port,
    host: env.HOST ?? "0.0.0.0",
    sessionSecret,
    sessionTtlSeconds: 60 * 60 * 24 * 7, // 7 days
    otpTtlSeconds: 60 * 10, // 10 minutes
    otpMaxAttempts: 5,
    allowedOrigins,
    isProduction,
    mail,
    captcha,
    trustProxy: ["true", "1"].includes(
      (env.TRUST_PROXY ?? "").trim().toLowerCase(),
    ),
    redisUrl: env.REDIS_URL?.trim() || undefined,
    previewJwt,
    storage,
  };
}
