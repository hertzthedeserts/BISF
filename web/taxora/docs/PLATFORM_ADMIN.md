# Platform administration (Phase 7)

A console and API for Kenyan Avalara staff — not for tenants.

## Separation from tenants

- Platform admins live in their own table (`platform_admins`), not `users`.
- Their tokens are signed with **`PLATFORM_JWT_SECRET`** (must be ≥ 32 characters
  and different from `JWT_ACCESS_SECRET`) and a dedicated audience. A tenant
  token can never reach `/admin/*`, and an admin token can never reach the
  tenant API. If the secret is missing, the admin API refuses all requests (503).
- **Admins see metadata, not business data**: tenants, plans, subscriptions,
  platform invoices and counts. Never a tenant's customers, invoices,
  payments or permits. Supporting a tenant inside their data needs their
  own login (a future "support access with consent" feature).
- Everything admins do is written to `platform_audit_logs` (including failed
  logins, and viewing a tenant's detail), and actions affecting a tenant are
  also written to that tenant's own audit log.

## Creating admins

Production: no signup, no seed. Run on a trusted machine:

```bash
PLATFORM_ADMIN_EMAIL=ops@example.com PLATFORM_ADMIN_PASSWORD='a long passphrase' pnpm --filter api admin:create
```

The password comes from an environment variable so it stays out of shell
history. Development: `pnpm db:seed` creates `admin@platform.local` /
`ChangeMe123!` unless `NODE_ENV=production`.

## What admins can do

| | Endpoint |
|---|---|
| Sign in (5/min limit) | `POST /admin/auth/login` |
| List / search businesses | `GET /admin/tenants?search=` |
| Business detail (metadata, subscription, platform invoices, counts) | `GET /admin/tenants/:id` |
| Suspend (reason required) / reactivate | `POST /admin/tenants/:id/suspend`, `.../reactivate` |
| Platform invoices (`?status=OPEN`) | `GET /admin/billing-invoices` |
| Record a payment (M-Pesa / bank reference) | `POST /admin/billing-invoices/:id/mark-paid` |
| Admin audit trail (`?tenantId=`) | `GET /admin/audit` |

Web: `/admin/login` and `/admin`.

**Suspension** revokes every session at once. The tenant guard checks tenant
status on every request, so access tokens still in flight stop working
immediately, as do API keys and SCIM tokens. Login returns a clear
"suspended" message. Data is kept untouched. Reactivating restores access.

## Not in Phase 7

- Admin MFA (do this before production; same gap as tenant MFA), admin roles
  (all admins are equal today), IP allow-listing for the console.
- Support access to tenant data with the tenant's consent; impersonation (deliberately absent).
- Plan editing in the console (edit the `plans` table directly for now).
