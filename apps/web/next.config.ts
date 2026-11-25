import type { NextConfig } from "next";

const apiOrigin = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

const cspDirectives = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://challenges.cloudflare.com https://js.hcaptcha.com https://www.gstatic.com https://cdn.jsdelivr.net",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${apiOrigin} http://localhost:8080 https:`,
  "font-src 'self' data: https://fonts.gstatic.com",
  "frame-src 'self' https://challenges.cloudflare.com https://newassets.hcaptcha.com https://*.hcaptcha.com",
  `connect-src 'self' ${apiOrigin} http://localhost:4000 http://localhost:8080 https://challenges.cloudflare.com https://hcaptcha.com https://*.hcaptcha.com https://www.gstatic.com https://cdn.jsdelivr.net https:`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const config: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  transpilePackages: [
    "@vowverse/contracts",
    "@vowverse/themes",
    "@vowverse/template-engine",
    "@vowverse/scenes",
    "@vowverse/sections",
    "@vowverse/ui",
  ],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          { key: "Content-Security-Policy", value: cspDirectives },
        ],
      },
    ];
  },
};

export default config;
