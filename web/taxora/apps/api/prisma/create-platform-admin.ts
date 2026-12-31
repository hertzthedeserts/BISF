// Creates (or re-activates and resets the password of) a platform admin.
// The password is read from an environment variable so it never lands in
// shell history:
//
//   PLATFORM_ADMIN_EMAIL=ops@example.com PLATFORM_ADMIN_PASSWORD='...' pnpm --filter api admin:create
//
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

async function main() {
  const email = process.env.PLATFORM_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.PLATFORM_ADMIN_PASSWORD;
  if (!email || !password) throw new Error('Set PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD');
  if (password.length < 12) throw new Error('Use a password of at least 12 characters');
  const prisma = new PrismaClient();
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const admin = await prisma.platformAdmin.upsert({
    where: { email }, update: { passwordHash, isActive: true }, create: { email, passwordHash },
  });
  await prisma.platformAuditLog.create({ data: { adminId: admin.id, action: 'PLATFORM_ADMIN_PROVISIONED_BY_CLI', details: { email } } });
  console.log(`Platform admin ready: ${email}`);
  await prisma.$disconnect();
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
