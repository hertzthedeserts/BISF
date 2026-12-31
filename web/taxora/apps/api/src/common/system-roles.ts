// The permission catalogue and the system roles every tenant can have.
// Used by prisma/seed.ts and by code that creates roles on demand (SCIM/SSO
// provisioning), so the two can never disagree. Every phase ADDS here.

export const BASE_PERMISSIONS = [
  'tenants:manage',
  'users:manage',
  'roles:manage',
  'audit:read',
  // Phase 2
  'customers:manage',
  'products:manage',
  'invoices:create',
  'invoices:read',
  'invoices:issue',
  // Phase 3
  'etims:read',   // see device status, receipts and submission queue
  'etims:manage', // configure/initialize the device, retry failed submissions
  // Phase 4
  'payments:read',      // see payment accounts, statements, matches, balances
  'payments:reconcile', // add accounts, import statements, allocate/unallocate, ignore lines
  // Phase 5
  'permits:read',   // see locations, permits, expiry dashboard, download scans
  'permits:manage', // add/edit locations and permits, renew, upload/delete scans
  // Phase 6
  'billing:read',   // see plan, usage and platform invoices
  'billing:manage', // change plan, cancel/resume (OWNER only by default)
  // Phase 7
  'apikeys:manage', // create/revoke API keys and SCIM tokens
  'sso:manage',     // configure single sign-on
] as const;

export const SYSTEM_ROLES: Record<string, readonly string[]> = {
  OWNER: BASE_PERMISSIONS,
  ADMIN: [
    'users:manage', 'roles:manage', 'audit:read', 'customers:manage', 'products:manage', 'invoices:create', 'invoices:read',
    'invoices:issue', 'etims:read', 'etims:manage', 'payments:read', 'payments:reconcile', 'permits:read', 'permits:manage',
    'billing:read', 'apikeys:manage', 'sso:manage',
  ],
  STAFF: ['customers:manage', 'invoices:create', 'invoices:read', 'etims:read', 'payments:read', 'permits:read'],
};

/** Finds a tenant's system role, creating it with its standard permissions if this tenant doesn't have it yet. */
export async function ensureSystemRole(db: any, tenantId: string, name: string): Promise<{ id: string }> {
  const existing = await db.role.findUnique({ where: { tenantId_name: { tenantId, name } } });
  if (existing) return existing;
  const keys = SYSTEM_ROLES[name];
  if (!keys) throw new Error(`Unknown system role ${name}`);
  const perms = await db.permission.findMany({ where: { key: { in: [...keys] } } });
  try {
    return await db.role.create({
      data: { tenantId, name, isSystem: true, permissions: { create: perms.map((p: { id: string }) => ({ permissionId: p.id })) } },
    });
  } catch (e: any) {
    if (e?.code === 'P2002') return db.role.findUniqueOrThrow({ where: { tenantId_name: { tenantId, name } } }); // created concurrently
    throw e;
  }
}
