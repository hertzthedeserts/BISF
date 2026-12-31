# Architecture — Phase 1: Foundation

This document explains how Phase 1 is put together and, more importantly,
the shape every later phase (2–7) should fit into. If a later phase's
design doesn't match this document, update this document as part of that
phase's PR — it should never go stale.

## System diagram

```text
                    ┌───────────────────────────┐
                    │   Web (Next.js/TypeScript) │
                    └─────────────┬─────────────┘
                                  │ REST (JSON, Bearer JWT)
                                  ▼
                    ┌───────────────────────────┐
                    │   API (NestJS/TypeScript)  │
                    │  /api/v1/*   /api/docs     │
                    └─────────────┬─────────────┘
                                  │
                 ┌────────────────┼────────────────┐
                 ▼                ▼                ▼
            Auth module     Users module     Tenants module
                 │                │                │
                 └────────────────┼────────────────┘
                                  ▼
                         Prisma (tenant-aware)
                                  │
                                  ▼
                    ┌───────────────────────────┐
                    │   PostgreSQL (+ RLS)       │
                    └───────────────────────────┘

                    Redis — sessions/rate-limit backing (Phase 1 uses it
                    only via @nestjs/throttler; queues arrive in Phase 4+)
```

Later phases add sibling modules (Invoices, Tax, Etims, Reconciliation,
Permits, Billing) alongside Auth/Users/Tenants — they don't replace this
core. Each new module gets its own `*.module.ts`, is registered in
`app.module.ts`, and follows the same guard stack (see below).

## Request lifecycle

Every authenticated request passes through, in order:

1. **`ThrottlerGuard`** (global) — basic rate limiting.
2. **`JwtAuthGuard`** — validates the bearer JWT, populates `request.user`
   as a `RequestUser` (`userId`, `tenantId`, `roles`, `permissions`) —
   see `src/common/decorators/current-user.decorator.ts`.
3. **`TenantGuard`** — asserts `request.user.tenantId` exists. This
   proves the *caller* belongs to a tenant; it does not yet prove any
   specific resource being requested belongs to that tenant.
4. **`RolesGuard`** — checks `@Roles(...)` / `@RequirePermissions(...)`
   metadata on the route against the caller's roles/permissions.
5. **Controller → Service** — the service method takes `tenantId`
   explicitly (from `@CurrentUser()`, never from the URL/body) and
   filters every query by it. This is tenant-isolation layer one.
6. **`PrismaService`** — layer two is Postgres Row-Level Security
   (`scripts/rls-setup.sql`), reached via `PrismaService.forTenant()`,
   which sets `app.current_tenant_id` for the duration of a transaction.
   A bug that forgets the `tenantId` filter in step 5 still can't leak
   rows, because RLS blocks it at the database level.

See `docs/TENANCY_AND_RBAC.md` for the full data model behind steps 2–4.

## Why a modular monolith, not microservices

One NestJS app, one deployable, with clearly separated modules
(`auth/`, `users/`, `tenants/`, and later `invoices/`, `etims/`, etc.).
Each module could be extracted into its own service later without a
rewrite, because:

- Modules only talk to each other through their exported services, not
  by reaching into each other's Prisma models directly.
- The Prisma schema is one file today (`apps/api/prisma/schema.prisma`);
  splitting it later means splitting by module boundary, which the
  current module layout already respects.

Don't introduce a second deployable (a new microservice) until an actual
scaling or team-ownership problem requires it — see Section 4 of the
master system prompt ("do not prematurely introduce microservices").

## Where things live

| Concern | Location |
|---|---|
| Data model | `apps/api/prisma/schema.prisma` |
| Migrations | `apps/api/prisma/migrations/` (generated, committed) |
| RLS policies | `scripts/rls-setup.sql` |
| Auth logic | `apps/api/src/auth/` |
| Invoicing (Phase 2) | `apps/api/src/invoices/`, `customers/`, `products/` |
| VAT calculation | `apps/api/src/invoices/tax-engine.ts` |
| eTIMS (Phase 3) | `apps/api/src/etims/` — see `docs/ETIMS.md` |
| Payment reconciliation (Phase 4) | `apps/api/src/reconciliation/` — see `docs/RECONCILIATION.md` |
| RBAC guards/decorators | `apps/api/src/common/` |
| Audit logging | `apps/api/src/audit/` |
| API docs (generated) | `http://localhost:4000/api/docs` |
| Frontend | `apps/web/app/` (Next.js App Router) |

## Extending this in later phases

1. Add models to `prisma/schema.prisma`, run `pnpm migrate:dev`
   (see `README.md` → "Running updates / migrations").
2. Add a new module under `apps/api/src/`, following the
   auth/users/tenants pattern: `*.module.ts`, `*.service.ts`,
   `*.controller.ts` with `@ApiTags(...)` for docs.
3. Register the module in `app.module.ts`.
4. Protect routes with the same guard stack
   (`JwtAuthGuard, TenantGuard, RolesGuard`) and scope every service
   query by `tenantId`.
5. Add a tenant-isolation e2e test for the new resource
   (see `docs/TENANCY_AND_RBAC.md` → "Testing checklist").
6. Update this file if the module introduces a new architectural
   pattern (a queue, an external API client, a new guard).

## Patterns added in Phase 3

- **External API client behind an adapter.** `EtimsAdapter` has one
  implementation per mode (simulator, KRA OSCU), injected under the
  `ETIMS_ADAPTERS` token, so tests swap in a scripted fake and later
  integrations (M-Pesa, banks) can follow the same shape.
- **A database-backed outbox.** Work for an external system is written to
  a table (`etims_submissions`) in the same transaction as the business
  change, then processed outside it. Claims use a guarded `updateMany` plus
  an expiring lock, so any number of workers are safe.
- **In-process worker.** `EtimsWorker` polls the outbox on a timer. When the
  Redis queue arrives (Phase 4+) it replaces the timer, not the service.
- `EtimsModule` reads invoice rows directly via Prisma to build payloads,
  because `InvoicesModule` depends on it (importing back would be circular).

## Patterns added in Phase 4

- **Derived, never stored, money state.** Paid/balance is computed from
  allocations and credit notes on read (`ReconciliationService.balances`).
  Issued documents stay immutable.
- **Row locks for money movements.** Allocation locks the statement line,
  then the document (always that order) with `SELECT … FOR UPDATE`, and
  re-checks both amounts inside the transaction.
- **Pure parse → match pipeline.** File parsers and the matcher are pure
  functions with their own unit tests; the service only does I/O. A future
  live feed (M-Pesa Daraja webhook) plugs in at the parsed-line stage.
- `ReconciliationModule` is imported by `InvoicesModule` (for balances), and
  reads invoices directly via Prisma, for the same circularity reason as eTIMS.

## Phase 5

- `PermitsModule` (`apps/api/src/permits/`, see `docs/PERMITS.md`): status is derived on read like payment balances; uploads are type-checked by content and served as attachments with `nosniff`.

## Phase 6

- `BillingModule` (`apps/api/src/billing/`, see `docs/BILLING.md`) is imported by Invoices, Reconciliation and Permits for `assertCan()` entitlement checks (402). Subscription state is synced on demand under a row lock, with an hourly worker as backstop.

## Phase 7

- Two token realms: tenant JWTs (`JWT_ACCESS_SECRET`) and platform-admin JWTs (`PLATFORM_JWT_SECRET` + audience), with separate guards. `JwtAuthGuard` also accepts tenant API keys; `ScimGuard` only SCIM tokens.
- `TenantGuard` now queries the database per request (user active, tenant status).
- Outbound calls to tenant-supplied URLs (SSO) go through `sso/safe-fetch.ts` (SSRF checks).
