# Vowverse

Immersive wedding invitations. Phase 0 scaffold — see `docs/PHASE0_KICKOFF.md`.

```bash
corepack enable
pnpm install
pnpm --filter @vowverse/web dev   # http://localhost:3000/demo
```

## Configuration

Copy `.env.example` to `.env` and fill in the placeholders.

### Auth email (OTP)

Sign-in codes are sent by the API's mailer, selected with `MAIL_PROVIDER`:

- `console` (default outside production): codes are printed to the API log. Not allowed when `NODE_ENV=production`.
- `resend`: sends through Resend. Requires `RESEND_API_KEY` and `MAIL_FROM`.

In production the API also requires `SESSION_SECRET` (32+ characters). Set `CORS_ORIGINS` to the web origin(s) and `TRUST_PROXY=true` when running behind a reverse proxy.
