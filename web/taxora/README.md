# Kenyan Avalara — Phases 1–7

**Phase 1 — Foundation:** auth, multi-tenancy, RBAC, audit logging.
**Phase 2 — Invoice engine:** customers, products, VAT calculation,
invoices, credit/debit notes, PDF output.
**Phase 3 — KRA eTIMS:** every issued document is queued and submitted to
eTIMS (local simulator by default, KRA OSCU when configured); the KRA
receipt and QR code are printed on the PDF. See `docs/ETIMS.md`.
**Phase 4 — Payment reconciliation:** import M-Pesa and bank statement CSVs,
match payments to invoices (automatically when the payer quoted the invoice
number, otherwise as suggestions), and track paid / balance per document.
See `docs/RECONCILIATION.md`.
**Phase 5 — County permits:** track each location's licences (Single Business
Permit, fire, health, signage, liquor...), expiry warnings, fees and scans.
See `docs/PERMITS.md`.
**Phase 6 — Billing & subscriptions:** plans with limits, 14-day trial, monthly
platform invoices, overdue handling. See `docs/BILLING.md`.
**Phase 7 — Platform admin & enterprise:** staff console (suspend, record payments),
API keys, SCIM user provisioning, OIDC single sign-on. See `docs/PLATFORM_ADMIN.md`,
`docs/ENTERPRISE.md`.

See the master system prompt
for the full 7-phase roadmap. Each phase adds to this codebase; it
doesn't replace it.

## Documentation

| Doc | What it covers |
|---|---|
| `docs/ARCHITECTURE.md` | System diagram, request lifecycle, module layout, how to extend it in later phases |
| `docs/ETIMS.md` | Phase 3: eTIMS modes, submission lifecycle and retries, configuration, what must be verified with KRA before going live |
| `docs/PLATFORM_ADMIN.md` | Phase 7: staff console, separation from tenants, suspension |
| `docs/ENTERPRISE.md` | Phase 7: API keys, SCIM, SSO setup and security checks |
| `docs/BILLING.md` | Phase 6: subscription lifecycle, limits, what is blocked when unpaid |
| `docs/PERMITS.md` | Phase 5: permit statuses, renewals, scan upload rules |
| `docs/RECONCILIATION.md` | Phase 4: statement formats, de-duplication, matching rules, balances |
| `docs/INVOICING.md` | Phase 2: invoice lifecycle, how VAT is calculated, what's deliberately not built yet |
| `docs/TENANCY_AND_RBAC.md` | The multi-tenant data model, the two isolation layers (app-level + Postgres RLS), RBAC checks, seeded roles, testing checklist |
| `docs/SECURITY.md` | What's implemented, what's explicitly deferred (MFA enforcement, secrets manager, etc.), logging discipline |
| `docs/CONTRIBUTING.md` | Day-to-day dev workflow for adding a feature in any phase |
| `/api/docs` (once running) | Live, generated API reference (Swagger/OpenAPI) — always in sync with the actual DTOs/controllers |

## Stack

- **API**: NestJS + TypeScript + Prisma + PostgreSQL + Redis
- **Web**: Next.js + TypeScript
- **Infra**: Docker Compose (local), Terraform (cloud — add in a later phase)

Prisma was chosen specifically so schema updates stay simple as six
more phases add tables — see "Running updates" below.

## First-time setup

```bash
cp .env.example apps/api/.env  # the API and Prisma read their settings from apps/api/.env
cp .env.example .env           # used by Docker; defaults are fine for local dev
corepack enable
pnpm install
pnpm migrate:generate           # generates the Prisma client (needs internet)

docker compose up -d postgres redis

pnpm migrate:dev               # creates the DB schema, prompts for a migration name first run
psql "$DATABASE_URL" -f scripts/rls-setup.sql   # apply Postgres row-level security
pnpm db:seed                   # permissions (incl. etims:*, payments:*), VAT rules, demo tenant: owner@demo.local / ChangeMe123!
                               # (re-run after every update — it's safe and grants new permissions to existing owners)

pnpm dev:api                   # http://localhost:4000
pnpm dev:web                   # http://localhost:3000
```

Then open **KRA eTIMS** in the web app, save a SIMULATOR device and
initialize it; documents issued after that get a (simulated) receipt.
Put a generated `ETIMS_ENCRYPTION_KEY` in `apps/api/.env` first (see `.env.example`).

### Docker

`docker compose up -d --build` runs Postgres, Redis, the API and the web app.
Apply migrations and the seed from the host first (`pnpm migrate:deploy`,
`pnpm db:seed`). If ports 4000/3000 are busy, set `API_HOST_PORT` /
`WEB_HOST_PORT` (and `DOCKER_DATABASE_URL` to use another database).

## Running updates / migrations

This is the workflow every future phase (2–7) follows — it never changes:

1. Edit `apps/api/prisma/schema.prisma` — add new models/fields for whatever
   the phase needs (invoices, tax rules, eTIMS transactions, etc.). Never
   destructively rewrite an existing model that has data — add nullable
   columns or new tables instead, and write a data migration if a field
   must move.
2. Run `pnpm migrate:dev` locally. Prisma diffs the schema against the DB,
   generates a timestamped SQL migration file under
   `apps/api/prisma/migrations/`, and applies it.
3. Commit the generated migration folder — it's the source of truth for
   what changes in every other environment.
4. If the change adds tenant-owned tables, add matching RLS policies to
   `scripts/rls-setup.sql` and re-run it.
5. In CI and production, `pnpm migrate:deploy` applies any migrations
   that haven't run yet — it never generates new ones and never prompts,
   so it's safe to run unattended (see `.github/workflows/ci.yml`).
6. If new base permissions are needed (e.g. `invoices:create` in Phase 2),
   add them to `prisma/seed.ts` and re-run `pnpm db:seed` (upsert-based,
   safe to re-run anytime).

Rolling back a bad migration: `npx prisma migrate resolve` (see Prisma
docs) — never hand-edit the `_prisma_migrations` table.

## Testing

```bash
pnpm test:api     # unit tests
pnpm test:e2e     # integration tests, incl. tenant-isolation.e2e-spec.ts
```

`tenant-isolation.e2e-spec.ts` is the most important file in this phase —
it proves Tenant A cannot read Tenant B's data, including by guessing
IDs (IDOR). **Every later phase that adds a new tenant-owned resource
must add an equivalent test before that feature ships.**

## Demo login

After seeding: tenant slug `demo`, email `owner@demo.local`, password
`ChangeMe123!` — change it immediately, this is a local-dev convenience
only and must never be seeded in a production environment.

Platform admin (development only, at `/admin`): `admin@platform.local` /
`ChangeMe123!`, created by the seed unless `NODE_ENV=production`.

## What's deliberately NOT here yet

All seven phases are built; see each phase's doc for what still needs real-world verification. Live M-Pesa (Daraja) feeds are an open Phase 4 follow-up. KRA item registration
and OSCU sandbox verification are open Phase 3 follow-ups (`docs/ETIMS.md`).
