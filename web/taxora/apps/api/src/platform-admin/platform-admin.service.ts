import { ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { BillingService } from '../billing/billing.service';
import { PLATFORM_AUDIENCE, platformSecret } from './platform-admin.guard';

// Verified against on unknown emails, so a failed login takes as long as a wrong password.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= argon2.hash('timing-equaliser-not-a-password', { type: argon2.argon2id }));

/**
 * What platform staff can do. Deliberately metadata only: tenants, plans,
 * subscriptions, platform invoices and counts — never a tenant's customers,
 * invoices or payments. Every action is written to the platform audit log
 * and, when it affects a tenant, to that tenant's own audit log too.
 */
@Injectable()
export class PlatformAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
  ) {}

  private log(adminId: string | null, action: string, targetTenantId: string | null, details: object, ipAddress?: string) {
    return this.prisma.platformAuditLog.create({ data: { adminId, action, targetTenantId, details: details as any, ipAddress } });
  }

  async login(email: string, password: string, ipAddress?: string) {
    const secret = platformSecret(); // fail closed before touching credentials
    const admin = await this.prisma.platformAdmin.findUnique({ where: { email: email.trim().toLowerCase() } });
    const ok = await argon2.verify(admin?.passwordHash ?? (await getDummyHash()), password).catch(() => false);
    if (!admin || !admin.isActive || !ok) {
      await this.log(admin?.id ?? null, 'PLATFORM_LOGIN_FAILED', null, { email }, ipAddress);
      throw new UnauthorizedException('Invalid credentials');
    }
    await this.prisma.platformAdmin.update({ where: { id: admin.id }, data: { lastLoginAt: new Date() } });
    await this.log(admin.id, 'PLATFORM_LOGIN', null, {}, ipAddress);
    const accessToken = await this.jwt.signAsync(
      { sub: admin.id, kind: 'platform' },
      { secret, audience: PLATFORM_AUDIENCE, expiresIn: process.env.PLATFORM_JWT_TTL ?? '30m' },
    );
    return { accessToken, admin: { email: admin.email, fullName: admin.fullName } };
  }

  async listTenants(search?: string) {
    const q = search?.trim();
    const tenants = await this.prisma.tenant.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { slug: { contains: q, mode: 'insensitive' } }] } : {},
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true, name: true, slug: true, status: true, createdAt: true, suspendedAt: true, suspensionReason: true,
        subscription: { select: { status: true, trialEndsAt: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, plan: { select: { code: true, name: true } } } },
        _count: { select: { users: true } },
      },
    });
    return tenants;
  }

  async tenantDetail(adminId: string, tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true, name: true, slug: true, status: true, createdAt: true, suspendedAt: true, suspensionReason: true,
        subscription: { include: { plan: true, pendingPlan: true } },
        _count: { select: { users: true, invoices: true, paymentAccounts: true, businessLocations: true } },
      },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');
    const billingInvoices = await this.prisma.billingInvoice.findMany({ where: { tenantId }, orderBy: { periodStart: 'desc' }, take: 24 });
    await this.log(adminId, 'PLATFORM_VIEWED_TENANT', tenantId, {});
    return { ...tenant, billingInvoices };
  }

  async suspend(adminId: string, tenantId: string, reason: string, ipAddress?: string) {
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!t) throw new NotFoundException('Tenant not found');
    if (t.status === 'SUSPENDED') throw new ConflictException('Tenant is already suspended');
    await this.prisma.$transaction([
      this.prisma.tenant.update({ where: { id: tenantId }, data: { status: 'SUSPENDED', suspendedAt: new Date(), suspensionReason: reason } }),
      // End every session now; the tenant guard also blocks any access token still in flight.
      this.prisma.session.updateMany({ where: { tenantId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.log(adminId, 'TENANT_SUSPENDED', tenantId, { reason }, ipAddress);
    await this.audit.record({ tenantId, action: 'TENANT_SUSPENDED_BY_PLATFORM', resourceType: 'Tenant', resourceId: tenantId, newState: { reason } });
    return this.prisma.tenant.findUnique({ where: { id: tenantId } });
  }

  async reactivate(adminId: string, tenantId: string, ipAddress?: string) {
    const res = await this.prisma.tenant.updateMany({
      where: { id: tenantId, status: 'SUSPENDED' }, data: { status: 'ACTIVE', suspendedAt: null, suspensionReason: null },
    });
    if (res.count !== 1) throw new ConflictException('Tenant is not suspended');
    await this.log(adminId, 'TENANT_REACTIVATED', tenantId, {}, ipAddress);
    await this.audit.record({ tenantId, action: 'TENANT_REACTIVATED_BY_PLATFORM', resourceType: 'Tenant', resourceId: tenantId });
    return this.prisma.tenant.findUnique({ where: { id: tenantId } });
  }

  listBillingInvoices(status?: 'OPEN' | 'PAID' | 'VOID') {
    return this.prisma.billingInvoice.findMany({
      where: status ? { status } : {}, orderBy: { dueAt: 'asc' }, take: 200,
      include: { tenant: { select: { name: true, slug: true } }, plan: { select: { name: true } } },
    });
  }

  async markInvoicePaid(adminId: string, invoiceId: string, method: string, reference: string, ipAddress?: string) {
    const inv = await this.billing.markPaid(invoiceId, method, reference, { platformAdminId: adminId });
    await this.log(adminId, 'BILLING_INVOICE_MARKED_PAID', inv.tenantId, { invoice: inv.number, method, reference }, ipAddress);
    return inv;
  }

  auditLog(tenantId?: string) {
    return this.prisma.platformAuditLog.findMany({
      where: tenantId ? { targetTenantId: tenantId } : {}, orderBy: { createdAt: 'desc' }, take: 200,
      include: { admin: { select: { email: true } } },
    });
  }
}
