# Vowverse — Handoff & Next Steps

> Audience: the next engineer or AI agent picking up this repo.
> Status as of 2026-11-23, branch `feat/e2e-workflow`.
> Product plan: `WEDDING_PLATFORM_PLAN.md` (section numbers below refer to it).

---

## 1. What Vowverse is

A multi-tenant platform for 3D wedding invitation sites.

- A couple (tenant) signs in with an email OTP.
- They create a site with a public slug and pick a template/theme.
- Guests visit `/<slug>`, see the (3D) invitation and submit an RSVP.
- The couple views RSVPs in a dashboard and exports them as CSV.

The goal of this phase was **one working end-to-end workflow**. Later phases refine each piece.

---

## 2. Repository layout

npm workspaces, Node 22.

| Path | What it is |
|---|---|
| `apps/api` | Fastify 5 API: auth, sites, RSVPs. Prisma repository plus an in-memory test double. |
| `apps/web` | Next 15 / React 19 front end with three, r3f and drei. |
| `apps/workers` | Background worker skeleton (not wired up yet). |
| `packages/contracts` | Shared zod schemas and types (`RsvpInput`, site/auth payloads). |
| `packages/db` | Prisma schema, migrations, `sql/rls.sql` and the db client helpers. |
| `packages/template-engine`, `scenes`, `sections`, `themes`, `ui` | Rendering building blocks. These are mostly scaffolding (see §6–§7 of the plan). |

### API source (`apps/api/src`)

- `app.ts`: builds the Fastify app and registers plugins and routes.
- `config.ts`: env parsing and validation. It fails fast on bad config.
- `crypto.ts`: HMAC OTP and session-token hashing.
- `main.ts`: entry point.
- `plugins/auth.ts`: `createRequireAuth` and the CSRF/Origin check.
- `repositories/types.ts`: repository interfaces.
- `repositories/prisma.ts`: the real Postgres implementation.
- `routes/auth.ts`, `routes/sites.ts`, `routes/rsvps.ts`.
- `__tests__/`:
  - `auth-and-isolation.test.ts`
  - `config.test.ts`, `mailer.test.ts`, `rsvps.test.ts`
  - `memory-rls-store.ts`: an in-memory repository that mimics RLS.

### Web routes (`apps/web/app`)

- `/` is the landing page.
- `/[slug]` is the public invitation page, which includes `components/RsvpForm.tsx`.
- `/login` handles OTP request and verify.
- `/dashboard` lists the tenant's sites.
- `/dashboard/sites/[id]` shows site detail, the RSVP table and the CSV download link.
- `lib/api.ts` is the fetch wrapper. It sends `credentials: "include"` and `x-requested-with: vowverse-web`.

---

## 3. Key architecture decisions (do not break these)

1. **Tenant isolation via Postgres FORCE RLS.**
   - Every repository transaction runs `SET LOCAL ROLE vowverse_app` and sets the tenant GUCs.
   - Policies live in `packages/db/sql/rls.sql`. They are applied after migrations by `npm run db:migrate`.
   - Never query tenant tables outside the transaction helper.
2. **Two repository implementations must stay in sync.**
   - The implementations are `repositories/prisma.ts` and `__tests__/memory-rls-store.ts`.
   - Any new repository method needs both implementations, plus a test.
3. **Auth.**
   - Email OTPs are HMAC-hashed with `SESSION_SECRET`. Session tokens are stored hashed.
   - Cookie: `vv_session` with `HttpOnly; Secure; SameSite=None; Partitioned`.
4. **CSRF.**
   - State-changing requests need either an Origin listed in `CORS_ORIGINS` or the header `x-requested-with: vowverse-web`.
5. **Roles.**
   - `owner`, `editor` and `viewer`.
   - Viewers get 403 on RSVP list and export, because RSVPs contain guest PII.
6. **CSV export.**
   - `csvCell` quotes every cell.
   - It prefixes cells that start with `= + - @ \t \r` with `'`, to block formula injection.

---

## 4. What was built in this phase

### Database

- Migration `0004_site_owner_fk`: adds a foreign key from site to its owner.
- Migration `0005_rsvps`: adds the RSVP table, scoped by tenant, with RLS policies in `rls.sql`.
- `schema.prisma` and `packages/db/src/index.ts` were updated to match.

### API

- `POST /v1/public/sites/:slug/rsvps`
  - Public, no auth.
  - Validates the slug with the regex and the body with `RsvpInput`.
  - Rate limit: 10 requests per 60 s per IP. **This limiter is in memory.**
  - Returns 201, or 400 (validation), 404 (unknown or unpublished slug) or 429.
- `GET /v1/sites/:siteId/rsvps`
  - Authenticated. Viewers get 403. Returns `{ rsvps }`.
- `GET /v1/sites/:siteId/rsvps.csv`
  - Authenticated. Viewers get 403. Returns a CSV download.
- Auth route and config hardening:
  - New env vars: `MAIL_PROVIDER`, `RESEND_API_KEY`, `MAIL_FROM`, `CORS_ORIGINS` and `TRUST_PROXY`.

### Web

- Login (OTP) page, dashboard, site detail with the RSVP table and CSV export, and the public RSVP form.

### Repo hygiene

- npm is the only package manager. `bun.lock` and `pnpm-lock.yaml` were removed and `package-lock.json` was added.
- `apps/web/tsconfig.tsbuildinfo` was removed and gitignored.
- A stray copy of the plan under `public/assets/aistudio/` was removed.
- CI workflow updated (`.github/workflows/ci.yml`). README and `.env.example` updated.

### Verification

| Check | Result |
|---|---|
| `npm run typecheck` | ✅ exit 0 |
| API tests (`npm test`) | ✅ 10 passed, 1 skipped |
| `next build` (web) | ✅ exit 0 |
| Live Postgres RLS test | ⏭ skipped locally. Runs only when a real `DATABASE_URL` is available (CI). |
| Migrations 0004/0005 on a real DB | ⚠️ Not verified locally (no Postgres on the dev machine). CI now runs them against a Postgres 16 service and fails if the RLS test is skipped. |

---

## 5. Known gaps and risks (fix first)

| # | Gap | Why it matters | Suggested fix |
|---|---|---|---|
| G1 ✅ VERIFIED IN CI + SCRIPTED | Migrations 0004–0006, live RLS policies, and real 2-instance Redis rate limiting. | Isolation bugs are silent and serious. | CI runs Postgres 16 + Redis 7 services and fails if live tests skip. Run `npm run verify:staging -- --strict` against staging Postgres, Redis, and Resend before cutover. |
| G2 ✅ FIXED | The RSVP rate limiter is an in-memory `Map`. | It resets on restart, is not shared across instances and grows without bound. | Move it to Redis (`REDIS_URL`) with a sliding window, or use `@fastify/rate-limit` with a Redis store. Also limit per slug. |
| G3 ✅ FIXED | `request.ip` is used for rate limiting. | Behind a proxy, every request shares one IP unless `TRUST_PROXY` is set correctly. | Document the deployment proxy and set `TRUST_PROXY` to a precise value. |
| G4 ✅ FIXED | Mail provider wiring. | OTP emails need a real provider in production. | Finish the Resend adapter behind `MAIL_PROVIDER`. Keep the console/dev provider for local work. Add bounce and error handling. |
| G5 ✅ FIXED | Running `npx prisma generate` from the repo root fails with "Could not find Prisma Schema". | Confuses newcomers (it is not a code bug). | Use `npm run db:generate`, or add `"prisma": { "schema": "packages/db/prisma/schema.prisma" }` to the root `package.json`. |
| G6 ✅ FIXED | RSVP duplicate & edit handling. | Guests may submit twice or need to update guest count/attendance. | Migration `0006_rsvp_edit_and_dedupe` adds unique `(site_id, email)` + hashed `edit_token_hash`, RLS `rsvps_public_edit_read`/`update`, `GET`/`PUT /v1/public/sites/:slug/rsvps/edit`, and hash-fragment `#rsvp-edit=` flow in `RsvpForm.tsx`. |
| G7 ✅ FIXED | CAPTCHA / bot protection on public RSVP endpoints. | Spam. | Server-side Turnstile & hCaptcha verification in `apps/api/src/captcha.ts` (`CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY`), browser widget `CaptchaWidget.tsx`, and updated CSP in `apps/web/next.config.ts`. |
| G8 ✅ FIXED | Packages for 3D, templates and themes are mostly scaffolding. | The product's differentiator is not built yet. | Implemented in P2 below. |

---

## 6. Prioritized next actions

Each item lists the plan section, scope and acceptance criteria.

### P0 — Stabilize what exists ✅ IMPLEMENTED

Status: G2–G7 are fully implemented and unit/integration-tested (`rate-limit.ts`, `captcha.ts`, `config.ts`, `routes/rsvps.ts`, `0006_rsvp_edit_and_dedupe`, `rls.sql`, `RsvpForm.tsx`, `CaptchaWidget.tsx`). For G1, CI runs live Postgres 16 RLS tests + live Redis 7 2-instance rate-limit tests, `docker-compose.yml` includes both Postgres and Redis, and `npm run verify:staging` runs a single automated sign-off probe for Postgres FORCE RLS, 2-instance Redis, and live Resend delivery.

1. **Verify on real Postgres, Redis & Resend (G1).** ✅
   - Live RLS test in `apps/api/src/__tests__/auth-and-isolation.test.ts` asserts cross-tenant read of `sites`/`rsvps`, `withPreviewVersion`, per-site RSVP email uniqueness, and `withPublicRsvpEdit` RLS isolation.
   - Live Redis 2-instance test in `apps/api/src/__tests__/rsvps.test.ts` runs against `REDIS_URL` in CI.
   - Run `npm run verify:staging -- --strict` against staging env vars to sign off on live Postgres, Redis, and Resend before production cutover.
2. **Redis rate limiter (G2, G3).** ✅
   - Verified with both an injected-store 2-instance API test and a live Redis 2-instance integration test in `apps/api/src/__tests__/rsvps.test.ts`.
3. **Mail provider (G4).** ✅
   - Resend adapter wired behind `MAIL_PROVIDER=resend`; dev console provider logs locally.
4. **Prisma schema path (G5).** ✅
   - Root `package.json` configures `"prisma": { "schema": "packages/db/prisma/schema.prisma" }`.
5. **RSVP duplicate & edit handling (G6).** ✅
   - Per-site normalized email uniqueness (`409 duplicate_rsvp`) + hashed single-use-issued `editToken` (`GET`/`PUT /v1/public/sites/:slug/rsvps/edit`) enforced by Postgres `FORCE RLS` (`withPublicRsvpEdit`) and wired into `RsvpForm.tsx` via `#rsvp-edit=` hash links.
6. **Turnstile / hCaptcha bot protection (G7).** ✅
   - Fail-closed server-side verifier (`apps/api/src/captcha.ts`) + browser widget (`apps/web/components/CaptchaWidget.tsx`) + CSP allowlist (`apps/web/next.config.ts`).

### P1 — Publishing and preview (plan §9) ✅ IMPLEMENTED

- Site states: `draft` (`publishedId === null`) and `published` (`publishedId !== null`). `GET /v1/public/sites/:slug` serves only published sites (returns 404 for drafts).
- Preview links: `POST /v1/sites/:siteId/preview` creates a frozen `SiteVersion` (`kind = 'preview'`) and signs a short-lived asymmetric JWT (`EdDSA`/`ES256`/`RS256`) using `PREVIEW_JWT_PRIVATE_KEY` (max 24 h TTL). `GET /v1/public/sites/:slug/preview` verifies the token with `PREVIEW_JWT_PUBLIC_KEY`, checks site/slug scoping, and reads the snapshot via `withPreviewVersion` RLS (`site_versions_public_preview_read`).
- Web route `/[slug]?preview=<token>` renders the frozen draft preview with a private preview banner and disables live RSVP submissions.
- Covered by unit & integration tests in `apps/api/src/__tests__/preview.test.ts`.

### P2 — Template and theme engine, 3D (plan §6, §7) ✅ IMPLEMENTED

- `template-engine`: `compileSiteDocument` validates untrusted JSON via `@vowverse/contracts` and resolves 3 templates (`royal-heritage`, `editorial-modern`, `festive-courtyard`), 4 themes, 3 scenes, and ordered sections with chronologically sorted events.
- `themes`: 4 full design token palettes (`traditional-indian`, `royal-jaipur`, `garden-botanical`, `modern-minimal`) applied via CSS variables (`toCssVars`).
- `scenes` & device tiering: 3 R3F scenes (`diya-mandap`, `lotus-pavilion`, `marigold-arch`) with `classifyDeviceTier` checking `prefers-reduced-motion`, `Save-Data`, WebGL2, software renderer detection, CPU cores, and memory. Three.js is lazy-loaded only on `high` tier devices; low/mid devices get art-directed 2D SVG heroes.
- All 3 templates and 4 themes render on `/[slug]` (explorable immediately on `/demo?template=...&theme=...`).

### P3 — Dashboard and onboarding (plan §8) ✅ IMPLEMENTED

- Onboarding wizard (`/dashboard/sites/new`): 4-step guided flow (Couple & Link, Events & Venue, Template/Theme/3D Scene, Sections & Launch) with Save Draft, 24h Preview Link, and Publish Live.
- Section editor with live preview (`/dashboard/sites/[id]`): split-pane studio with section reordering/toggling, real-time `InvitationView` preview, and desktop/mobile viewport toggle.
- Member invites & roles: `GET /v1/members`, `POST /v1/members/invite`, `PATCH /v1/members/:userId`, `DELETE /v1/members/:userId` with owner-only mutations, last-owner protection, `editor` alias mapped to `cohost`, RLS policy `users_tenant_member_read`, and Team & Roles UI in `/dashboard`. Covered by `apps/api/src/__tests__/members.test.ts`.

### P4 — Photographer uploads (plan §10)

- Direct-to-object-storage presigned uploads.
- Image processing in `apps/workers`: thumbnails and EXIF stripping.
- Per-tenant storage prefixes.

### P5 — AI face discovery (plan §11)

- Opt-in only, with explicit consent records (DPDP/GDPR).
- Biometric data is stored separately with deletion SLAs.
- **Needs a legal/product review before implementation.**

### P6 — Payments, modules and entitlements (plan §12, §13)

- Plan or entitlement table per tenant. Feature gates live in the API, not only in the UI.
- Payment provider webhooks with signature verification and idempotency keys.

### P7 — Security, scale and observability (plan §14, §15, §16)

- Security headers and CSP for the web app.
- Audit log for role changes and exports.
- Structured logs with request IDs, plus metrics and tracing.
- Error tracking.
- CI: lint, typecheck, test, build, migrations against Postgres in CI, and dependency audit.

---

## 7. Commands

```bash
npm install                 # postinstall runs prisma generate
cp .env.example .env        # then fill in values locally (never commit .env)
npm run db:up               # start Postgres (and Redis) via docker compose
npm run db:migrate          # prisma migrate deploy + apply rls.sql
npm run db:seed
npm run dev                 # web + api
npm run dev:api             # api only
npm run typecheck
npm test
npm run lint
npm run build
npm run verify:staging      # live Postgres RLS + Redis 2-instance + Resend check
npm run db:down
```

### Required env vars

Names only. See `.env.example`.

- Database: `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DATABASE_URL`
- App: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_API_URL`, `API_PORT`
- Secrets: `SESSION_SECRET`, `PREVIEW_JWT_PUBLIC_KEY`, `PREVIEW_JWT_PRIVATE_KEY`
- Infra: `REDIS_URL`, `CORS_ORIGINS`, `TRUST_PROXY`
- Mail: `MAIL_PROVIDER`, `RESEND_API_KEY`, `MAIL_FROM`, `STAGING_VERIFY_EMAIL` (optional staging probe)
- Bot protection: `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY`, `NEXT_PUBLIC_CAPTCHA_PROVIDER`, `NEXT_PUBLIC_CAPTCHA_SITE_KEY`

---

## 8. Rules for the next agent

- **Never commit secrets.**
  - `.env*` files stay local. Only `.env.example`, with placeholder values, is tracked.
  - Generate a fresh JWT keypair and `SESSION_SECRET` per environment.
  - Any key that was ever pasted into chat or a tool should be treated as compromised and rotated.
- Every new tenant table needs all of the following:
  - a `tenant_id` column
  - a policy in `rls.sql`
  - `FORCE ROW LEVEL SECURITY`
  - a methods pair (Prisma and memory)
  - a test proving cross-tenant isolation
- Public endpoints need zod validation, rate limiting and no PII in responses.
- Keep the npm workspaces. Do not reintroduce bun or pnpm lockfiles.
- Run `npm run typecheck && npm test && npm run build` before every PR.
- Work on feature branches and open PRs into `main`.
