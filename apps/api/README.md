# @vowverse/api (Phase 1)

NestJS modular monolith: `auth`, `sites`, `snapshots`, `media`, `rsvp`, `payments`.
Not scaffolded in Phase 0 on purpose — the vertical slice renders from a static
SiteDocument. First endpoints: `POST /sites/:id/previews` (creates a frozen
`site_versions` row + Ed25519 JWT) and `POST /sites/:id/publish`.
