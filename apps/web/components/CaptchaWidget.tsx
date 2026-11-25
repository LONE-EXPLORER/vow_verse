"use client";
import { useEffect, useRef, useState } from "react";

type BrowserCaptchaProvider = "turnstile" | "hcaptcha";

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove?: (widgetId?: string) => void;
}

interface HCaptchaApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ) => string | number;
  reset: (widgetId?: string | number) => void;
  remove?: (widgetId?: string | number) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
    hcaptcha?: HCaptchaApi;
  }
}

const RAW_PROVIDER = (
  process.env.NEXT_PUBLIC_CAPTCHA_PROVIDER ?? ""
)
  .trim()
  .toLowerCase();
const SITE_KEY = (process.env.NEXT_PUBLIC_CAPTCHA_SITE_KEY ?? "").trim();

const ACTIVE_PROVIDER: BrowserCaptchaProvider | null =
  (RAW_PROVIDER === "turnstile" || RAW_PROVIDER === "hcaptcha") &&
  SITE_KEY.length > 0
    ? RAW_PROVIDER
    : null;

const SCRIPT_URLS: Record<BrowserCaptchaProvider, string> = {
  turnstile:
    "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
  hcaptcha: "https://js.hcaptcha.com/1/api.js?render=explicit",
};

export function isCaptchaConfigured(): boolean {
  return ACTIVE_PROVIDER !== null;
}

function loadProviderScript(provider: BrowserCaptchaProvider): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-vowverse-captcha="${provider}"]`,
    );
    if (existing) {
      if (
        (provider === "turnstile" && window.turnstile) ||
        (provider === "hcaptcha" && window.hcaptcha)
      ) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("captcha_script_failed")), {
        once: true,
      });
      return;
    }

    const script = document.createElement("script");
    script.src = SCRIPT_URLS[provider];
    script.async = true;
    script.defer = true;
    script.dataset.vowverseCaptcha = provider;
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => reject(new Error("captcha_script_failed")), {
      once: true,
    });
    document.head.appendChild(script);
  });
}

export function CaptchaWidget({
  onToken,
  resetKey = 0,
}: {
  onToken: (token: string | null) => void;
  resetKey?: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | number | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!ACTIVE_PROVIDER) return;
    let cancelled = false;

    loadProviderScript(ACTIVE_PROVIDER)
      .then(() => {
        if (cancelled || !containerRef.current) return;
        const container = containerRef.current;
        container.innerHTML = "";

        const options = {
          sitekey: SITE_KEY,
          callback: (token: string) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(null),
          "error-callback": () => onTokenRef.current(null),
        };

        if (ACTIVE_PROVIDER === "turnstile" && window.turnstile) {
          widgetIdRef.current = window.turnstile.render(container, options);
        } else if (ACTIVE_PROVIDER === "hcaptcha" && window.hcaptcha) {
          widgetIdRef.current = window.hcaptcha.render(container, options);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });

    return () => {
      cancelled = true;
      const id = widgetIdRef.current;
      widgetIdRef.current = null;
      if (id === null) return;
      try {
        if (ACTIVE_PROVIDER === "turnstile") {
          window.turnstile?.remove?.(String(id));
        } else if (ACTIVE_PROVIDER === "hcaptcha") {
          window.hcaptcha?.remove?.(id);
        }
      } catch {
        // Ignore cleanup errors if provider unloaded.
      }
    };
  }, []);

  useEffect(() => {
    if (!ACTIVE_PROVIDER || resetKey === 0 || widgetIdRef.current === null) {
      return;
    }
    onTokenRef.current(null);
    try {
      if (ACTIVE_PROVIDER === "turnstile") {
        window.turnstile?.reset(String(widgetIdRef.current));
      } else if (ACTIVE_PROVIDER === "hcaptcha") {
        window.hcaptcha?.reset(widgetIdRef.current);
      }
    } catch {
      // Ignore reset errors.
    }
  }, [resetKey]);

  if (!ACTIVE_PROVIDER) return null;

  return (
    <div className="captcha-slot" aria-label="Human verification">
      <div ref={containerRef} />
      {loadError && (
        <p className="error" role="alert">
          Could not load verification widget. Please refresh and try again.
        </p>
      )}
    </div>
  );
}
