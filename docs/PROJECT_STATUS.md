# Vowverse — Project Status & Progress Analysis

> Snapshot as of 2026-11-24, verified against the codebase and [`docs/NEXT_STEPS.md`](./NEXT_STEPS.md).

---

## Bottom-Line Score

- **Full `docs/NEXT_STEPS.md` Roadmap (P0–P7):** **~67 / 100**
- **Launchable Invitation + RSVP + Photographer Gallery MVP (P0–P4 + launch hygiene):** **~95 / 100**

Vowverse has a solid multi-tenant foundation and a working end-to-end couple-to-guest and photographer-to-client product (OTP auth, Postgres `FORCE RLS`, live studio editor, 24h signed draft previews, 3 templates, 4 themes, tier-gated 3D scenes, team roles, duplicate-safe/editable RSVPs with Turnstile/hCaptcha protection, CSV export, and full P4 photographer galleries with presigned uploads, magic-byte validation, `sharp` WebP derivative processing, EXIF/GPS stripping, password/expiry-protected masonry galleries with lightbox, and client proofing selections). The remaining ~33% of the full roadmap covers AI face discovery (P5), payments/entitlements (P6), and production observability/deployment (P7).

---

## Pillar-by-Pillar Scorecard (Verified Against Code)

| Track | Scope (`docs/NEXT_STEPS.md`) | Score | Verified Reality in Repo |
|---|---|---:|---|
| **P0** | Stabilize & Core Gaps (G1–G7) | **95%** | **Done:** Redis rate limiter (`apps/api/src/rate-limit.ts`) with per-IP/per-slug caps, `TRUST_PROXY`, Resend mailer (`MAIL_PROVIDER=resend`), root Prisma schema config, CI Postgres 16 + Redis 7 live integration jobs, `docker-compose.yml` Postgres + Redis, automated `npm run verify:staging` sign-off script (**G1**), RSVP per-site email deduplication + RLS-enforced edit tokens & UI flow (**G6**), Turnstile/hCaptcha server verifier + web widget + CSP allowlist (**G7**).<br>**Operational sign-off:** Run `npm run verify:staging -- --strict` once staging Postgres/Redis/Resend credentials are provisioned. |
| **P1** | Publishing & Previews (§9) | **100%** | Draft vs. published states, immutable `SiteVersion` snapshots, asymmetric JWT 24h preview links (`POST /v1/sites/:siteId/preview`, `GET /v1/public/sites/:slug/preview`), `withPreviewVersion` RLS, preview banner + disabled RSVPs on `/[slug]?preview=...`. |
| **P2** | Templates, Themes & 3D (§6–§7) | **100%** | **Done:** 3 templates, 4 CSS-variable themes, sculpted glTF 2.0 `.glb` models (`apps/web/public/models/*.glb`, generated via `apps/web/scripts/generate-models.mjs` and verified under §7 byte budgets in `packages/scenes/src/__tests__/scenes.test.ts`), `GLTFLoader` wired with `DRACOLoader` + `KTX2Loader` + `MeshoptDecoder` + `RoomEnvironment` PBR lighting and procedural fallback (`apps/web/components/DiyaCanvas.tsx`), GPU/reduced-motion/`Save-Data` tiering (`apps/web/lib/device-tier.ts`) with SVG fallbacks, full `@vowverse/ui` shared design-system package (`ThemeSurface`, `Button`, `Card`, `StatusBadge`, `Notice`, `ThemeSwatchRow`, `SectionHeader`, `OrnamentalDivider`), and interactive Template/Theme/3D Scene `/demo` switcher. |
| **P3** | Dashboard, Studio & Roles (§8) | **100%** | 4-step onboarding wizard (`/dashboard/sites/new`) with per-step validation & local draft auto-save, split-pane live editor (`/dashboard/sites/[id]`) with section reorder/toggle, full couple/locale/heading fields, desktop/mobile + 2D/3D preview toggles, unsaved-change discard, embedded Guest RSVPs tab with headcount metrics/search/filters & CSV export, Viewer read-only Studio guard, and full team/roles CRUD (`/v1/members/*`) with last-owner UI + API protection, inline member removal confirmation, and unit/integration tests. |
| **P4** | Photographer Uploads (§10) | **100%** | **Done:** Migration `0007_photographer_galleries` + Prisma models (`galleries`, `photos`, `photo_variants`, `photo_selections`) with Postgres `FORCE ROW LEVEL SECURITY` & `withPublicGallerySlug`; presigned direct-upload API (`POST /v1/galleries/:galleryId/uploads`, `POST /v1/uploads/:photoId/complete`) supporting GCS V4 signed URLs and path-confined local fallback; magic-byte validation (`@vowverse/workers`); idempotent `sharp` derivative pipeline (auto-rotate, EXIF/GPS stripping, ~400px `thumb`, ~2000px `web`, optional `watermarked` WebP, bounded concurrency & Cloud Run push server); Studio Photo Galleries tab with parallel drag-and-drop uploader (`UploadQueueController`, 3–5 concurrent, pause/resume/retry, deduplication); public `/g/[slug]` gallery with unguessable slugs, scrypt password gate, expiry enforcement, responsive lazy/srcset masonry grid, zoom/swipe/keyboard Lightbox, client proofing favorites/notes, formula-safe CSV export, abandoned-upload cleanup, and dual-bucket GCS CORS/lifecycle/monitoring Terraform config. |
| **P5** | AI Face Discovery (§11) | **0%** | Not started (explicitly gated on DPDP/GDPR legal & biometric consent review). |
| **P6** | Payments & Entitlements (§12–§13) | **0%** | No plans/entitlements table, no server-side "pay to publish" gates, no payment webhooks/idempotency keys or UPI-QR gifts. |
| **P7** | Security, Scale & Observability (§14–§16) | **40%** | **Done:** CSP & security headers (`apps/web/next.config.ts`), GitHub Actions CI with Postgres 16 + Redis 7 + Lighthouse budgets, GCP Terraform dual-bucket storage + lifecycle + Cloud Run worker & monitoring alert skeleton (`infra/terraform/`).<br>**Missing:** Audit logs (role changes & CSV exports), structured logs with request IDs, metrics/tracing/error tracking, `npm run lint` + dependency audit in CI, applying/validating Terraform. |

---

## Fast Path Forward

1. **To launch a clean Beta/MVP (95 → 100 on MVP):**
   - Run `npm run verify:staging -- --strict` against your staging Postgres, Redis, and Resend credentials to sign off on **G1**.
   - Finish **P7 basics** (audit logs for exports/role changes, structured request-ID logging, error tracking, `lint` + `npm audit` in CI).
2. **To monetize & differentiate next (67 → 85+ on Full Roadmap):**
   - Build **P6** (entitlements + payment webhooks) for "free draft, pay to publish" monetization and UPI-QR gifts.
   - Leave **P5** (AI face discovery) last until legal and DPDP/GDPR biometric consent requirements are signed off.
