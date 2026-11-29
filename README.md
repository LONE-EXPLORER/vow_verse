# Vowverse

Immersive wedding invitations: a multi-tenant platform with a Fastify API, a Next.js web app, image-processing workers and Postgres (Prisma, FORCE RLS).

## Status

Code-complete MVP: build, typecheck and tests pass. It is **not yet validated on real infrastructure**:

- RLS against a real Postgres: not verified (only the in-memory store is tested)
- Redis rate limiting across two API instances: not verified
- Resend email on staging: not verified
- `npm run verify:staging -- --strict`: not run

See `docs/PROJECT_STATUS.md`, `docs/NEXT_STEPS.md` and `docs/PHASE0_KICKOFF.md` for details.

## Quick start

Requires Node >= 22 and npm.

```bash
npm install
npm run dev        # web, http://localhost:3000/demo
npm run dev:api    # API
```

Other commands:

```bash
npm run db:up        # start local Postgres (docker-compose)
npm run db:migrate   # prisma migrate deploy + sql/rls.sql
npm run db:seed
npm run typecheck
npm test
npm run build
```

### Placeholder 3D models

`apps/web/public/models/*.glb` are generated **placeholders** (one triangle, valid glTF 2.0) so the scenes tests pass. Replace them with real art. To regenerate:

```bash
node scripts/generate-placeholder-glbs.mjs --force
```

## Configuration

Copy `.env.example` to `.env` and fill in the placeholders.

### Auth email (OTP)

Sign-in codes are sent by the API's mailer, selected with `MAIL_PROVIDER`:

- `console` (default outside production): codes are printed to the API log. Not allowed when `NODE_ENV=production`.
- `resend`: sends through Resend. Requires `RESEND_API_KEY` and `MAIL_FROM`.

In production the API also requires `SESSION_SECRET` (32+ characters). Set `CORS_ORIGINS` to the web origin(s) and `TRUST_PROXY=true` when running behind a reverse proxy.

## Database migrations

Migrations `0001`–`0008` live in `packages/db/prisma/migrations/`, each with a `down.sql` for rollback. `db:migrate` runs `prisma migrate deploy` and then applies `packages/db/sql/rls.sql`.

### 0008 — drive imports

- Enums: `ImportJobStatus`, `ImportItemStatus`.
- Tables: `import_jobs`, `import_items`. OAuth tokens are intentionally **not** stored in Postgres.
- Idempotency: UNIQUE `import_items(gallery_id, drive_file_id)`.
- Foreign keys: CASCADE on tenant, gallery and job references; RESTRICT on `photographer_id`; SET NULL on `photo_id`.
- RLS: applied by `rls.sql` (grants to `vowverse_app`, ENABLE + FORCE RLS, policies `import_jobs_tenant_isolation` and `import_items_tenant_isolation`).
- Rollback: `0008_drive_imports/down.sql`.
