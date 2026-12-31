# Multi-tenancy & RBAC model

## Data model

```text
Tenant
 ├── User (unique per tenant: [tenantId, email] — same email CAN exist
 │         in two different tenants as two different people)
 ├── Role (unique per tenant: [tenantId, name] — each tenant gets its
 │         own OWNER/ADMIN/STAFF rows, not shared global roles)
 ├── Session (refresh tokens, tenant-scoped)
 └── AuditLog (append-only, tenant-scoped)

Permission (global — "users:manage", "invoices:create", etc.)
 └── RolePermission (join table: which permissions a tenant's role has)

UserRole (join table: which roles a user in a tenant has)
```

Two design choices worth knowing before extending this:

- **Permissions are global, Roles are per-tenant.** This lets every
  tenant customize what "ADMIN" means for them (once a later phase adds
  a role-editing UI) without a schema change — you only ever add new
  `Permission` rows (e.g. `invoices:create` in Phase 2), never new
  per-tenant permission tables.
- **A user belongs to exactly one tenant.** There is no
  multi-tenant-membership model in Phase 1. If a person genuinely needs
  access to two businesses, they sign up twice with the same email —
  Phase 1's uniqueness constraint is `[tenantId, email]`, not `email`
  alone, so this works today. A "invite an existing user into a second
  tenant" flow is out of scope for Phase 1.

## Isolation: two independent layers

**Layer 1 — application-level filtering.** Every service method that
touches tenant-owned data takes `tenantId` as an explicit parameter and
includes it in the `where` clause. `tenantId` always comes from the
authenticated JWT (`@CurrentUser()`), **never** from a URL param or
request body — this is what defeats IDOR attacks (guessing another
tenant's resource ID).

**Layer 2 — Postgres Row-Level Security.** `scripts/rls-setup.sql`
enables RLS on every tenant-owned table and adds a policy that compares
`tenant_id` to the Postgres session variable `app.current_tenant_id`.
`PrismaService.forTenant(tenantId, fn)` sets that variable for the
duration of a transaction. If Layer 1 is ever forgotten in a new query,
Layer 2 still blocks the cross-tenant read/write at the database level.

**Both layers are required.** Layer 1 alone is one missed `where`
clause away from a data leak. Layer 2 alone would work but throws away
free, cheap, compile-time-visible protection that code review can catch.

## RBAC checks in a controller

```typescript
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('invoices')            // hypothetical Phase 2 example
export class InvoicesController {
  @RequirePermissions('invoices:create')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateInvoiceDto) {
    return this.invoicesService.create(user.tenantId, dto);
  }
}
```

`@Roles('OWNER')` and `@RequirePermissions(...)` can be combined; a
route passes only if both conditions are satisfied (see
`src/common/guards/roles.guard.ts`).

## Seeded roles (Phase 1)

| Role | Permissions (Phase 1) |
|---|---|
| `OWNER` | everything (`tenants:manage`, `users:manage`, `roles:manage`, `audit:read`) — plus every permission any later phase adds, automatically granted at signup |
| `ADMIN` | `users:manage`, `roles:manage`, `audit:read` |
| `STAFF` | none yet — later phases grant STAFF specific permissions like `invoices:create` |

Adding a new permission in a later phase: add the key to
`BASE_PERMISSIONS` (or a phase-specific list) in `prisma/seed.ts`, decide
which seeded roles get it, and re-run `pnpm db:seed` (upserts are safe to
re-run).

## Testing checklist for a new tenant-owned resource

Copy this into the PR that adds a new resource (invoices, permits,
reconciliations, ...):

- [ ] Every table has a `tenantId` column and a foreign key to `Tenant`
- [ ] Every service method takes `tenantId` explicitly and filters by it
- [ ] RLS policy added to `scripts/rls-setup.sql` for the new table
- [ ] e2e test: Tenant A cannot list Tenant B's records
- [ ] e2e test: Tenant A cannot fetch a specific Tenant B record by ID
      (IDOR) — expect `404`, not `200` with wrong data or a `500`
- [ ] New permissions (if any) added to `prisma/seed.ts` and granted to
      the appropriate seeded roles
