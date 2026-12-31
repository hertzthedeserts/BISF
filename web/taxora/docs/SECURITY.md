# Security — Phase 1

## Implemented in this phase

| Control | Where |
|---|---|
| Password hashing | Argon2id (`argon2` package), `src/auth/auth.service.ts` |
| Access tokens | Short-lived JWT (default 15m), `JWT_ACCESS_SECRET` |
| Refresh tokens | Random 48-byte token, hashed with Argon2id before storage in `Session.refreshTokenHash` — the plaintext token is never stored |
| MFA | Schema and login-flow hook are in place (`User.mfaEnabled`, `User.mfaSecret`, `verifyTotp()`); **TOTP verification itself is not implemented yet** — wire up `otplib` before enabling MFA in any non-local environment |
| Rate limiting | Global `ThrottlerGuard` (100 req/min) + a tighter per-route limit on `/auth/login` (5 req/min) to slow credential stuffing |
| Input validation | Global `ValidationPipe` with `whitelist` + `forbidNonWhitelisted`, `class-validator` decorators on every DTO |
| Tenant isolation | See `docs/TENANCY_AND_RBAC.md` — RLS + application-level filtering |
| Audit logging | Append-only `AuditLog` table; login success/failure, logout, and tenant creation are logged in Phase 1 |
| Generic auth errors | Login always returns `"Invalid credentials"` regardless of whether the tenant, email, or password was wrong — prevents user enumeration |
| Secrets | Loaded from environment variables (`.env`, excluded via `.gitignore`); nothing in `schema.prisma` or seed data is a real secret |
| CORS | Restricted to `WEB_ORIGIN` (defaults to `localhost:3000`) |

## Explicitly NOT done yet (tracked for later phases)

- **MFA enforcement** — the hook exists but `verifyTotp()` throws until a
  real TOTP library is wired in. Do not flip `mfaEnabled` to `true` for
  any real user until this is implemented and tested.
- **httpOnly cookie-based token storage** — the Phase 1 frontend stores
  the access token in `sessionStorage` for simplicity. Before this goes
  near production traffic, move token issuance to an httpOnly, secure
  cookie set by the API, to reduce XSS token-theft exposure.
- **Secrets manager integration** — Phase 1 uses plain environment
  variables. Section 16 of the master prompt calls for a secure secrets
  manager (e.g. AWS Secrets Manager, GCP Secret Manager, HashiCorp
  Vault) in a production deployment; Phase 1 doesn't wire one up.
- ~~API key rotation, SSO, SCIM~~ — done in Phase 7, see `docs/ENTERPRISE.md`
  and `docs/PLATFORM_ADMIN.md`. Since Phase 7 the tenant guard re-checks the
  user (active) and tenant (not suspended) on every request, so
  deprovisioning and suspension take effect immediately.
- **Webhook signature verification** — not applicable yet (eTIMS has no
  inbound webhooks); needed when M-Pesa / bank callbacks arrive.

## Outbound integrations (Phase 3: KRA eTIMS)

| Control | Where |
|---|---|
| SSRF | The KRA base URL comes only from server config (`ETIMS_OSCU_BASE_URL`), never tenant input; redirects are refused |
| Timeouts | Every KRA call has a timeout (`ETIMS_HTTP_TIMEOUT_MS`, default 15s) |
| Device key at rest | OSCU `cmcKey` encrypted with AES-256-GCM (`src/etims/secret-box.ts`, key `ETIMS_ENCRYPTION_KEY`); never returned by the API, logged, or written to the audit log |
| Audit | Device configured/initialized, submission accepted, submission failed, retry requested |
| Stored payloads | Request/response bodies are kept for audit; they contain no secrets (the key goes in a header) |

The encryption key is a plain environment variable today; move it to a
secrets manager with the other secrets before production.

## File uploads (Phase 4: statement imports)

| Control | Where |
|---|---|
| Size limit | 5 MB, one file per request (multer limits + service check) |
| Kept in memory only | Files are parsed from memory and never written to disk; only the parsed lines and a SHA-256 of the file are stored |
| Parsed, not executed | CSV is parsed by our own parser; nothing is evaluated, and values are stored as text/decimals only |
| CSV injection | Statement text (names, references) is shown in the web app as text. Any future CSV/Excel **export** must escape cells starting with `=`, `+`, `-` or `@` |
| Tenant scoping | The target account must belong to the caller's tenant; lines, allocations and suggestions are scoped by tenant (e2e: `reconciliation.e2e-spec.ts`) |
| Personal data | Statements contain payer names and (masked) phone numbers — personal data under the Kenyan Data Protection Act. Retention and deletion rules are still to be defined (see below) |
- **Intrusion monitoring / anomaly detection** — out of scope for
  Phase 1; the audit log is the foundation later phases would alert on.

## Known gaps in tenant isolation (read this)

Layer 1 (every query filtered by the caller's `tenantId`) is implemented
and tested end to end. **Layer 2 (Postgres RLS) is only partly real
today:**

- `PrismaService.forTenant()` exists, but no service calls it yet — they
  use the plain client — so `app.current_tenant_id` is never set per request.
- The app connects as the database owner, and table owners bypass RLS
  unless the tables use `FORCE ROW LEVEL SECURITY` or the app uses a
  separate non-owner role.

(`scripts/rls-setup.sql` itself was broken until Phase 3: it referenced a
`tenant_id` column, but Prisma's columns are `"tenantId"` (TEXT). It now
runs cleanly. It still has no effect while the app connects as the owner.)

Until both are fixed, treat Layer 1 as the only active protection. Fixing
this (a non-owner `app` DB role + routing queries through `forTenant()`)
is the first task before any production deployment.

## Logging discipline

Never log: passwords, JWTs, refresh tokens (plaintext or hash), MFA
secrets, or full payment credentials. `AuditLog.newState`/`previousState`
are `Json` columns — when logging a change to a record that might
contain any of the above (e.g. a future `User.mfaSecret` update), redact
the sensitive field before writing the audit entry, don't log the raw
object.

## Kenyan Data Protection Act, 2019

Phase 1 does not yet implement data-subject rights (export, deletion),
consent management, or a documented retention policy — these are
Section 17 of the master prompt and should land alongside whichever
phase first stores meaningful personal data beyond login credentials
(likely Phase 2, once customer records exist). This document is not
legal advice; have Kenyan legal/compliance counsel review the eventual
implementation.
