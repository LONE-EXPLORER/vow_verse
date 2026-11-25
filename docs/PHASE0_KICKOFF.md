# Phase 0 Kickoff — Vowverse (placeholder name)

Full plan: `WEDDING_PLATFORM_PLAN.md` (v1.1).

## Phase 0 scope
- pnpm monorepo: `apps/web`, `apps/api`, `apps/workers`, `packages/*`
- Vertical slice: `/demo` renders a Zod-validated site document with the Traditional Indian theme, Devanagari invocation, events in IST, and a tier-gated 3D diya (CSS fallback on low/mid devices).
- CI: typecheck + build + Lighthouse budgets (LCP 2.5 s, CLS 0.1, TBT 200 ms, JS 180 KB).
- Terraform skeleton for GCP asia-south1 (Cloud Run, Cloud SQL PG16, GCS, Artifact Registry). Not applied.

## Decisions
| # | Topic | Decision | Status |
|---|---|---|---|
| Q1 | Product name | "Vowverse" placeholder | Default, changeable |
| Q2 | Market | India + NRI guests | Confirmed |
| Q3 | Pricing | Free draft, pay to publish | Default, changeable |
| Q4 | Who uploads media | Photographers + couple admins | Confirmed |
| Q5 | Photo AI | Face-match + highlights | Confirmed |
| Q6 | Payments | Platform fees + UPI-QR gifts | Default, changeable |
| Q7 | Preview model | Frozen snapshot (cheapest, least buggy) | Chosen |
| Q8 | Languages | English + Hindi | Default, changeable |
| Q9 | 3D content | 5 commissioned scenes + in-house integrator | Default, changeable |
| Q10 | Timeline / budget | — | **Open** |
| Q11 | Reference sites | — | **Open** |

## Exit criteria
- [ ] `pnpm -r typecheck` and web build green in CI
- [ ] `/demo` passes Lighthouse budgets on mobile preset
- [ ] Terraform `plan` clean against a dev project
- [ ] API (NestJS) health endpoint + Prisma migration for `sites` / `site_versions`
