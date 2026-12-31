// Seeds the base permission set and a demo tenant with an OWNER user.
// Run with: pnpm db:seed
// Safe to re-run — uses upserts throughout.

import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

// The permission catalogue and system roles live in src/common/system-roles.ts
// (shared with SCIM/SSO provisioning). Every phase ADDS there.
import { BASE_PERMISSIONS, SYSTEM_ROLES } from '../src/common/system-roles';

async function main() {
  for (const key of BASE_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { key },
      update: {},
      create: { key },
    });
  }

  // --- VAT rules (platform-wide, versioned). Rates are DATA, not code.
  // IMPORTANT: confirm these against current KRA guidance / the latest
  // Finance Act before using this for real invoices. To change a rate,
  // set effectiveUntil on the old row and ADD a new row — never edit.
  const VAT_RULES = [
    { category: 'STANDARD' as const, rate: '16' },
    { category: 'ZERO_RATED' as const, rate: '0' },
    { category: 'EXEMPT' as const, rate: '0' },
  ];
  const since = new Date('2020-01-01T00:00:00Z');
  for (const r of VAT_RULES) {
    await prisma.taxRule.upsert({
      where: { taxType_category_effectiveFrom: { taxType: 'VAT', category: r.category, effectiveFrom: since } },
      update: {},
      create: { taxType: 'VAT', category: r.category, rate: r.rate, effectiveFrom: since },
    });
  }

  // --- Subscription plans (platform-wide). PLACEHOLDER PRICES — set your
  // real prices before charging anyone. Existing rows are left alone, so
  // prices edited in the database survive a re-seed.
  const PLANS = [
    { code: 'STARTER', name: 'Starter', priceMonthly: '1500.00', maxDocumentsPerMonth: 100, maxPaymentAccounts: 1, maxLocations: 1, maxUsers: 3, sortOrder: 1,
      description: 'For a single shop getting started with eTIMS invoicing.' },
    { code: 'GROWTH', name: 'Growth', priceMonthly: '4500.00', maxDocumentsPerMonth: 1000, maxPaymentAccounts: 5, maxLocations: 5, maxUsers: 10, sortOrder: 2,
      description: 'For growing businesses with a few branches and payment channels.' },
    { code: 'BUSINESS', name: 'Business', priceMonthly: '12000.00', maxDocumentsPerMonth: null, maxPaymentAccounts: null, maxLocations: null, maxUsers: null, sortOrder: 3,
      description: 'No limits.' },
  ];
  for (const p of PLANS) {
    await prisma.plan.upsert({ where: { code: p.code }, update: {}, create: p });
  }

  const tenant = await prisma.tenant.upsert({
    where: { slug: 'demo' },
    update: {},
    create: {
      name: 'Demo Business Ltd',
      slug: 'demo',
    },
  });

  for (const [roleName, permKeys] of Object.entries(SYSTEM_ROLES)) {
    const role = await prisma.role.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: roleName } },
      update: {},
      create: {
        tenantId: tenant.id,
        name: roleName,
        isSystem: true,
      },
    });

    for (const key of permKeys) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
        update: {},
        create: { roleId: role.id, permissionId: permission.id },
      });
    }
  }

  // Make sure EVERY tenant's OWNER role has every permission, so tenants
  // created before a phase shipped get that phase's new permissions.
  const allPerms = await prisma.permission.findMany();
  const ownerRoles = await prisma.role.findMany({ where: { name: 'OWNER' } });
  for (const role of ownerRoles) {
    for (const perm of allPerms) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }
  }

  const ownerRole = await prisma.role.findUniqueOrThrow({
    where: { tenantId_name: { tenantId: tenant.id, name: 'OWNER' } },
  });

  const passwordHash = await argon2.hash('ChangeMe123!', { type: argon2.argon2id });

  const owner = await prisma.user.upsert({
    where: { tenantId_email: { tenantId: tenant.id, email: 'owner@demo.local' } },
    update: {},
    create: {
      tenantId: tenant.id,
      email: 'owner@demo.local',
      passwordHash,
      fullName: 'Demo Owner',
    },
  });

  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: owner.id, roleId: ownerRole.id } },
    update: {},
    create: { userId: owner.id, roleId: ownerRole.id },
  });

  // Phase 7: a development platform admin. Never in production — there,
  // create admins with `pnpm --filter api admin:create` (see docs/PLATFORM_ADMIN.md).
  if (process.env.NODE_ENV !== 'production') {
    await prisma.platformAdmin.upsert({
      where: { email: 'admin@platform.local' },
      update: {},
      create: { email: 'admin@platform.local', fullName: 'Dev Platform Admin', passwordHash },
    });
  }

  console.log('Seed complete.');
  console.log(`  Tenant slug: ${tenant.slug}`);
  console.log('  Login:       owner@demo.local / ChangeMe123!  <-- change immediately');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
