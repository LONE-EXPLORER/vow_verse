export type CaptchaProvider = "none" | "turnstile" | "hcaptcha";

export interface CaptchaConfig {
  provider: CaptchaProvider;
  secretKey?: string;
}

export interface CaptchaVerifyResult {
  ok: boolean;
  errorCodes?: string[];
}

export interface CaptchaVerifier {
  readonly provider: CaptchaProvider;
  readonly enabled: boolean;
  verify(token: string | undefined, remoteIp?: string): Promise<CaptchaVerifyResult>;
}

const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const HCAPTCHA_VERIFY_URL = "https://api.hcaptcha.com/siteverify";
const VERIFY_TIMEOUT_MS = 5_000;

export class NoopCaptchaVerifier implements CaptchaVerifier {
  readonly provider = "none" as const;
  readonly enabled = false;

  async verify(
    _token?: string,
    _remoteIp?: string,
  ): Promise<CaptchaVerifyResult> {
    return { ok: true };
  }
}

abstract class RemoteCaptchaVerifier implements CaptchaVerifier {
  readonly enabled = true;

  constructor(
    readonly provider: "turnstile" | "hcaptcha",
    private readonly verifyUrl: string,
    private readonly secretKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async verify(
    token: string | undefined,
    remoteIp?: string,
  ): Promise<CaptchaVerifyResult> {
    const trimmed = token?.trim();
    if (!trimmed || trimmed.length > 4096) {
      return { ok: false, errorCodes: ["missing-input-response"] };
    }

    const form = new URLSearchParams();
    form.set("secret", this.secretKey);
    form.set("response", trimmed);
    if (remoteIp) {
      form.set("remoteip", remoteIp);
    }

    try {
      const res = await this.fetchImpl(this.verifyUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
      });

      if (!res.ok) {
        return { ok: false, errorCodes: [`http-${res.status}`] };
      }

      const data = (await res.json()) as {
        success?: unknown;
        "error-codes"?: unknown;
      };
      if (data.success === true) {
        return { ok: true };
      }

      const errorCodes = Array.isArray(data["error-codes"])
        ? data["error-codes"].filter((c): c is string => typeof c === "string")
        : ["verification-failed"];
      return { ok: false, errorCodes };
    } catch {
      // Fail closed on network errors, timeouts, or malformed responses.
      return { ok: false, errorCodes: ["provider-unreachable"] };
    }
  }
}

export class TurnstileCaptchaVerifier extends RemoteCaptchaVerifier {
  constructor(secretKey: string, fetchImpl: typeof fetch = fetch) {
    super("turnstile", TURNSTILE_VERIFY_URL, secretKey, fetchImpl);
  }
}

export class HCaptchaVerifier extends RemoteCaptchaVerifier {
  constructor(secretKey: string, fetchImpl: typeof fetch = fetch) {
    super("hcaptcha", HCAPTCHA_VERIFY_URL, secretKey, fetchImpl);
  }
}

export function createCaptchaVerifier(
  config: CaptchaConfig,
  fetchImpl: typeof fetch = fetch,
): CaptchaVerifier {
  if (config.provider === "turnstile") {
    return new TurnstileCaptchaVerifier(config.secretKey!, fetchImpl);
  }
  if (config.provider === "hcaptcha") {
    return new HCaptchaVerifier(config.secretKey!, fetchImpl);
  }
  return new NoopCaptchaVerifier();
}
