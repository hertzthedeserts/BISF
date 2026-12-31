# Contributing

## Local setup

See `README.md` → "First-time setup". This document covers the ongoing
day-to-day workflow once that's done.

## Adding a feature (applies to every phase, 1 through 7)

1. **Schema first.** If the feature needs new data, edit
   `apps/api/prisma/schema.prisma`, then `pnpm migrate:dev`. Never hand-write
   SQL migrations — let Prisma generate them from the schema diff.
2. **Module.** New feature = new module under `apps/api/src/<feature>/`
   with `*.module.ts`, `*.service.ts`, `*.controller.ts`, following the
   pattern in `auth/`, `users/`, or `tenants/`. Register it in
   `app.module.ts`.
3. **Guard every controller** with
   `@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)` unless the route is
   intentionally public (like `/auth/signup`, `/auth/login`, `/health`).
4. **Scope every query by `tenantId`**, taken from `@CurrentUser()`.
   Never accept a `tenantId` from the request body or URL.
5. **Document the endpoint** with `@ApiTags(...)` / `@ApiOperation(...)`
   on the controller and `@ApiProperty(...)` on the DTO — this is what
   populates `/api/docs`. See `docs/ARCHITECTURE.md` → "Extending this in
   later phases".
6. **Test it**:
   - Unit tests for any non-trivial service logic.
   - An e2e test for the happy path.
   - If the feature adds a new tenant-owned resource, the
     tenant-isolation checklist in `docs/TENANCY_AND_RBAC.md` is
     mandatory, not optional.
7. **Audit log** any state-changing action a compliance officer or
   support engineer would plausibly need to trace later (see the
   examples list in Section 18 of the master system prompt), via
   `AuditService.record(...)`.
8. **Update `docs/ARCHITECTURE.md`** if the feature introduces a new
   architectural pattern (a queue, an external API client, a new kind
   of guard) — it should never fall out of date.

## Commit / PR expectations

- Commit generated Prisma migration folders — they're the source of
  truth for schema history, not something to `.gitignore`.
- CI (`.github/workflows/ci.yml`) runs `pnpm migrate:deploy` against a
  fresh database and then the full test suite on every PR. A migration
  that doesn't apply cleanly, or a test that fails, blocks merge.
- Don't hand-edit the `_prisma_migrations` table or resolve migration
  drift by editing history — use `npx prisma migrate resolve`.

## Code style

- TypeScript strict-ish settings are already in `tsconfig.json` per app
  — don't relax `strictNullChecks` or add broad `any` types to work
  around a type error; fix the type.
- Financial amounts (once Phase 2 introduces them): always
  `Decimal`/`numeric`, never `number`/`float`, per Section 15 of the
  master system prompt.
