import { randomUUID } from "node:crypto";
import net from "node:net";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyCookie from "@fastify/cookie";
import fastifyCors from "@fastify/cors";
import { loadConfig, type ApiConfig } from "./config";
import { createCaptchaVerifier, type CaptchaVerifier } from "./captcha";
import {
  PrismaAuthRepository,
  PrismaGalleryRepository,
  PrismaImportJobRepository,
  PrismaMemberRepository,
  PrismaSiteRepository,
  PrismaRsvpRepository,
} from "./repositories/prisma";
import type {
  AuthRepository,
  GalleryRepository,
  ImportJobRepository,
  MemberRepository,
  OtpMailer,
  SiteRepository,
  RsvpRepository,
} from "./repositories/types";
import { registerAuthRoutes } from "./routes/auth";
import { registerGalleryRoutes } from "./routes/galleries";
import { registerImportRoutes } from "./routes/imports";
import { registerMemberRoutes } from "./routes/members";
import { registerSiteRoutes } from "./routes/sites";
import { registerRsvpRoutes } from "./routes/rsvps";
import {
  FallbackRateLimitStore,
  MemoryRateLimitStore,
  RedisRateLimitStore,
  type RateLimitStore,
} from "./rate-limit";
import {
  GcsStorageAdapter,
  LocalStorageAdapter,
  type MediaStorageAdapter,
} from "./storage";

export interface BuildAppOptions {
  config?: ApiConfig;
  authRepo?: AuthRepository;
  siteRepo?: SiteRepository;
  rsvpRepo?: RsvpRepository;
  memberRepo?: MemberRepository;
  galleryRepo?: GalleryRepository;
  importJobRepo?: ImportJobRepository;
  storage?: MediaStorageAdapter;
  otpMailer?: OtpMailer;
  rateLimitStore?: RateLimitStore;
  captchaVerifier?: CaptchaVerifier;
  logger?: boolean;
}

class ConsoleOtpMailer implements OtpMailer {
  constructor(private readonly isProduction: boolean) {}

  async sendOtp(email: string, code: string): Promise<void> {
    if (this.isProduction) {
      const [local, domain] = email.split("@");
      const masked = `${(local ?? "").slice(0, 2)}***@${domain ?? "***"}`;
      console.info(`[auth] OTP queued for ${masked}`);
      return;
    }
    // Local dev convenience only; never logged in production.
    console.info(`[auth:dev] OTP for ${email}: ${code}`);
  }
}

export class SmtpOtpMailer implements OtpMailer {
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly from: string,
  ) {}

  /** Minimal SMTP client (no auth/TLS) for local dev sinks such as Mailpit. */
  async sendOtp(email: string, code: string): Promise<void> {
    const clean = (v: string) => v.replace(/[\r\n<>]/g, "");
    const lines = [
      `From: ${clean(this.from)}`,
      `To: ${clean(email)}`,
      "Subject: Your Vowverse sign-in code",
      "Content-Type: text/plain; charset=utf-8",
      "",
      `Your Vowverse sign-in code is ${code}. It expires in 10 minutes.`,
    ];
    const steps: Array<[string | null, string]> = [
      [null, "220"],
      ["EHLO vowverse.local", "250"],
      [`MAIL FROM:<${clean(this.from)}>`, "250"],
      [`RCPT TO:<${clean(email)}>`, "250"],
      ["DATA", "354"],
      [lines.join("\r\n") + "\r\n.", "250"],
      ["QUIT", "221"],
    ];
    await new Promise<void>((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      let buf = "";
      let i = 0;
      const fail = (e: Error) => {
        socket.destroy();
        reject(e);
      };
      socket.setTimeout(5000, () => fail(new Error("Mail provider error: SMTP timeout")));
      socket.on("error", (e) => fail(new Error(`Mail provider error: ${e.message}`)));
      socket.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        // A reply is complete when the last line is "NNN " (space, not dash).
        const ls = buf.split("\r\n").filter(Boolean);
        const last = ls[ls.length - 1];
        if (!last || !/^\d{3} /.test(last) || !buf.endsWith("\n")) return;
        buf = "";
        const cur = steps[i];
        if (!cur) return;
        const expect = cur[1];
        if (!last.startsWith(expect)) return fail(new Error(`Mail provider error: SMTP ${last.slice(0, 3)}`));
        i++;
        if (i >= steps.length) {
          socket.end();
          return resolve();
        }
        const next = steps[i];
        if (!next) return;
        socket.write((next[0] ?? "") + "\r\n");
      });
    });
  }
}

export class ResendOtpMailer implements OtpMailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async sendOtp(email: string, code: string): Promise<void> {
    const res = await this.fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: this.from,
        to: [email],
        subject: "Your Vowverse sign-in code",
        text: `Your Vowverse sign-in code is ${code}. It expires in 10 minutes.`,
      }),
    });
    if (!res.ok) {
      throw new Error(`Mail provider error: HTTP ${res.status}`);
    }
  }
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const authRepo = options.authRepo ?? new PrismaAuthRepository();
  const siteRepo = options.siteRepo ?? new PrismaSiteRepository();
  const rsvpRepo = options.rsvpRepo ?? new PrismaRsvpRepository();
  const memberRepo = options.memberRepo ?? new PrismaMemberRepository();
  const galleryRepo = options.galleryRepo ?? new PrismaGalleryRepository();
  const importJobRepo =
    options.importJobRepo ?? new PrismaImportJobRepository();
  const storage: MediaStorageAdapter =
    options.storage ??
    (config.storage.provider === "gcs"
      ? new GcsStorageAdapter({
          rawBucket: config.storage.rawBucket!,
          publicBucket: config.storage.publicBucket!,
          clientEmail: config.storage.gcsClientEmail!,
          privateKeyPem: config.storage.gcsPrivateKey!,
          mediaCdnUrl: config.storage.mediaCdnUrl,
        })
      : new LocalStorageAdapter(
          config.storage.localDir,
          config.sessionSecret,
          config.storage.publicApiBaseUrl,
        ));
  const otpMailer =
    options.otpMailer ??
    (config.mail.provider === "resend"
      ? new ResendOtpMailer(config.mail.resendApiKey!, config.mail.from!)
      : new ConsoleOtpMailer(config.isProduction));
  const captchaVerifier =
    options.captchaVerifier ?? createCaptchaVerifier(config.captcha);

  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: config.trustProxy,
    genReqId: (req) => {
      const h = req.headers["x-request-id"];
      const v = Array.isArray(h) ? h[0] : h;
      return v && /^[\w.-]{1,64}$/.test(v) ? v : randomUUID();
    },
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.decorateRequest("auth", null);

  let rateLimitStore: RateLimitStore;
  if (options.rateLimitStore) {
    rateLimitStore = options.rateLimitStore;
  } else if (config.redisUrl) {
    const { default: Redis } = await import("ioredis");
    rateLimitStore = new FallbackRateLimitStore(
      new RedisRateLimitStore(
        new Redis(config.redisUrl, { maxRetriesPerRequest: 1 }),
      ),
      (err) =>
        app.log.warn({ err }, "rate-limit backend failed; using local fallback"),
    );
  } else {
    rateLimitStore = new MemoryRateLimitStore();
  }
  app.addHook("onClose", async () => {
    await rateLimitStore.close?.();
  });

  await app.register(fastifyCookie);
  await app.register(fastifyCors, {
    credentials: true,
    origin(origin, cb) {
      if (!origin) {
        cb(null, false);
        return;
      }
      const normalized = origin.replace(/\/+$/, "");
      cb(null, config.allowedOrigins.includes(normalized));
    },
  });

  app.get("/healthz", async (_request, reply) => {
    return reply.code(200).send({ status: "ok" });
  });

  registerAuthRoutes(app, { authRepo, otpMailer, config });
  registerMemberRoutes(app, { authRepo, memberRepo, config });
  registerSiteRoutes(app, { authRepo, siteRepo, config, rateLimitStore });
  registerRsvpRoutes(app, {
    authRepo,
    rsvpRepo,
    config,
    rateLimitStore,
    captchaVerifier,
  });
  registerGalleryRoutes(app, {
    authRepo,
    galleryRepo,
    storage,
    config,
    rateLimitStore,
  });
  registerImportRoutes(app, {
    authRepo,
    importJobRepo,
    config,
    rateLimitStore,
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send({ error: "not_found" });
  });

  app.setErrorHandler((err, request, reply) => {
    app.log.error({ err, reqId: request.id, method: request.method, url: request.url });
    return reply.code(500).send({ error: "internal_server_error" });
  });

  return app;
}
