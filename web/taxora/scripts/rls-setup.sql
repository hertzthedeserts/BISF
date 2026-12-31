-- Row-Level Security: second layer of tenant isolation, behind the
-- application-level tenant scoping. Run this once after each
-- `prisma migrate deploy` against a fresh schema (idempotent).
--
-- Usage:
--   psql "$DATABASE_URL" -f scripts/rls-setup.sql
--
-- The app sets this per-connection/per-request before running queries:
--   SELECT set_config('app.current_tenant_id', '<tenant-uuid>', true);
--
-- Prisma names columns after the model fields, so the column is
-- "tenantId" (quoted, camelCase, TEXT) — not tenant_id. (Fixed in Phase 3;
-- earlier versions of this script referenced tenant_id and could not run.)

ALTER TABLE tenants      ENABLE ROW LEVEL SECURITY;

-- `tenants` itself has no "tenantId" column (it IS the tenant), so it is
-- enabled for RLS but intentionally has no row policy here — access to
-- it is controlled entirely at the application layer (platform admins only).
-- tax_rules is platform-wide, so it intentionally has no policy either.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'roles', 'sessions', 'audit_logs',
    -- Phase 2
    'customers', 'products', 'invoices', 'invoice_lines', 'document_sequences',
    -- Phase 3
    'etims_devices', 'etims_submissions',
    -- Phase 4
    'payment_accounts', 'statement_imports', 'statement_lines', 'payment_allocations',
    -- Phase 5
    'business_locations', 'permits', 'permit_documents',
    -- Phase 6 (plans and platform_counters are platform-wide: no policy)
    'subscriptions', 'billing_invoices',
    -- Phase 7 (platform_admins, platform_audit_logs: platform-wide; sso_login_states:
    -- read before anyone is signed in, keyed by an unguessable state value)
    'api_keys', 'sso_connections'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%s ON %I', t, t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%s ON %I USING ("tenantId" = current_setting(''app.current_tenant_id'', true))',
      t, t);
  END LOOP;
END $$;

-- NOTE: the `avalara` app role must NOT have BYPASSRLS. Only a separate
-- migration/admin role should bypass RLS, and it must never be used to
-- serve request traffic. Today the app connects as the table OWNER, which
-- bypasses RLS — see docs/SECURITY.md "Known gaps in tenant isolation".
