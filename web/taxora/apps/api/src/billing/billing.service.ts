import {
  ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException,
} from '@nestjs/common';
import Decimal from 'decimal.js';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { addDays, advanceCycle, DUE_DAYS, eatMonth, paymentState, TRIAL_DAYS } from './billing-cycle';

export type Entitlement = 'ISSUE_DOCUMENT' | 'ADD_PAYMENT_ACCOUNT' | 'ADD_LOCATION' | 'ADD_USER';

const LIMIT_FIELD = {
  ISSUE_DOCUMENT: ['maxDocumentsPerMonth', 'documents this month'],
  ADD_PAYMENT_ACCOUNT: ['maxPaymentAccounts', 'payment accounts'],
  ADD_LOCATION: ['maxLocations', 'locations'],
  ADD_USER: ['maxUsers', 'active users'],
} as const;

export class PaymentRequiredException extends HttpException {
  constructor(message: string) {
    super({ statusCode: 402, error: 'Payment Required', message }, HttpStatus.PAYMENT_REQUIRED);
  }
}

@Injectable()
export class BillingService {
  private readonly log = new Logger('Billing');

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private get vatRate() {
    return new Decimal(process.env.BILLING_VAT_RATE ?? '16');
  }
  get simulatedPayments() {
    return process.env.BILLING_SIMULATED_PAYMENTS === 'true';
  }

  plans() {
    return this.prisma.plan.findMany({ where: { isPublic: true }, orderBy: { sortOrder: 'asc' } });
  }

  // ---- subscription state ------------------------------------------------------

  /** Every tenant gets a trial the first time billing is touched (covers tenants created before Phase 6). */
  private async ensureSubscription(tenantId: string) {
    const existing = await this.prisma.subscription.findUnique({ where: { tenantId } });
    if (existing) return existing;
    const code = process.env.BILLING_TRIAL_PLAN ?? 'GROWTH';
    const plan = await this.prisma.plan.findUnique({ where: { code } });
    if (!plan) throw new Error(`Trial plan ${code} not found — run the seed`);
    try {
      return await this.prisma.subscription.create({
        data: { tenantId, planId: plan.id, status: 'TRIALING', trialEndsAt: addDays(new Date(), TRIAL_DAYS) },
      });
    } catch (e: any) {
      if (e?.code === 'P2002') return this.prisma.subscription.findUniqueOrThrow({ where: { tenantId } }); // created concurrently
      throw e;
    }
  }

  private async nextInvoiceNumber(tx: any): Promise<string> {
    const c = await tx.platformCounter.upsert({
      where: { key: 'billing_invoice' }, create: { key: 'billing_invoice', value: 1 }, update: { value: { increment: 1 } },
    });
    return `KA-${String(c.value).padStart(6, '0')}`;
  }

  /**
   * Brings a tenant's subscription up to date: starts paid periods when the
   * trial ends, raises one platform invoice per period, applies a pending
   * plan change at the period boundary, ends cancelled subscriptions, and
   * re-derives the status from unpaid invoices. Locked per subscription, and
   * invoices are unique per period, so concurrent calls can't double-bill.
   */
  async sync(tenantId: string, now = new Date()) {
    await this.ensureSubscription(tenantId);
    return this.prisma.$transaction(async (tx: any) => {
      await tx.$queryRaw`SELECT id FROM subscriptions WHERE "tenantId" = ${tenantId} FOR UPDATE`;
      const sub = await tx.subscription.findUniqueOrThrow({ where: { tenantId } });
      const cycle = advanceCycle({
        status: sub.status, trialEndsAt: sub.trialEndsAt, currentPeriodStart: sub.currentPeriodStart,
        currentPeriodEnd: sub.currentPeriodEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd, hasPendingPlan: !!sub.pendingPlanId,
      }, now);

      let planId = sub.planId;
      let pendingPlanId = sub.pendingPlanId;
      for (const p of cycle.periods) {
        if (p.switchesPlan && pendingPlanId) { planId = pendingPlanId; pendingPlanId = null; }
        const plan = await tx.plan.findUniqueOrThrow({ where: { id: planId } });
        const amount = new Decimal(plan.priceMonthly.toString());
        if (amount.lte(0)) continue;
        const exists = await tx.billingInvoice.findUnique({ where: { subscriptionId_periodStart: { subscriptionId: sub.id, periodStart: p.start } } });
        if (exists) continue;
        const vatAmount = amount.times(this.vatRate).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        await tx.billingInvoice.create({
          data: {
            number: await this.nextInvoiceNumber(tx), tenantId, subscriptionId: sub.id, planId,
            periodStart: p.start, periodEnd: p.end, amount: amount.toFixed(2), vatRate: this.vatRate.toFixed(4),
            vatAmount: vatAmount.toFixed(2), total: amount.plus(vatAmount).toFixed(2), dueAt: addDays(p.start, DUE_DAYS),
          },
        });
      }

      const base = cycle.cancelled ? 'CANCELLED' : (sub.status === 'TRIALING' && !cycle.started ? 'TRIALING' : (sub.status === 'CANCELLED' ? 'CANCELLED' : 'ACTIVE'));
      const open = await tx.billingInvoice.findMany({ where: { subscriptionId: sub.id, status: 'OPEN' }, select: { dueAt: true } });
      const state = paymentState(base, open.map((o: { dueAt: Date }) => o.dueAt), now);

      const updated = await tx.subscription.update({
        where: { id: sub.id },
        data: {
          status: state.status, planId, pendingPlanId,
          currentPeriodStart: cycle.currentPeriodStart, currentPeriodEnd: cycle.currentPeriodEnd,
          ...(cycle.cancelled && { cancelledAt: cycle.cancelledAt, cancelAtPeriodEnd: false }),
        },
        include: { plan: true, pendingPlan: true },
      });
      if (state.status !== sub.status) this.log.log(`Tenant ${tenantId} subscription ${sub.status} -> ${state.status}`);
      return { subscription: updated, restricted: state.restricted, restrictedSince: state.restrictedSince };
    });
  }

  async usage(tenantId: string, now = new Date()) {
    const month = eatMonth(now);
    const [documents, paymentAccounts, locations, users] = await Promise.all([
      this.prisma.invoice.count({ where: { tenantId, status: 'ISSUED', issuedAt: { gte: month.start, lt: month.end } } }),
      this.prisma.paymentAccount.count({ where: { tenantId, isActive: true } }),
      this.prisma.businessLocation.count({ where: { tenantId, isActive: true } }),
      this.prisma.user.count({ where: { tenantId, isActive: true } }),
    ]);
    return { documentsThisMonth: documents, paymentAccounts, locations, users, monthStart: month.start, monthEnd: month.end };
  }

  async overview(tenantId: string) {
    const { subscription, restricted, restrictedSince } = await this.sync(tenantId);
    const [usage, openInvoices] = await Promise.all([
      this.usage(tenantId),
      this.prisma.billingInvoice.findMany({ where: { tenantId, status: 'OPEN' }, orderBy: { dueAt: 'asc' } }),
    ]);
    const now = Date.now();
    return {
      subscription,
      restricted,
      restrictedSince,
      trialDaysLeft: subscription.status === 'TRIALING' ? Math.max(0, Math.ceil((subscription.trialEndsAt.getTime() - now) / 86_400_000)) : null,
      usage,
      openInvoices,
      amountDue: openInvoices.reduce((s, i) => s.plus(i.total.toString()), new Decimal(0)).toFixed(2),
      simulatedPayments: this.simulatedPayments,
    };
  }

  // ---- tenant actions -------------------------------------------------------------

  async changePlan(tenantId: string, userId: string, planCode: string) {
    const plan = await this.prisma.plan.findFirst({ where: { code: planCode, isPublic: true } });
    if (!plan) throw new NotFoundException('Plan not found');
    const { subscription: sub } = await this.sync(tenantId);
    const now = new Date();
    let effect: string;

    if (sub.status === 'TRIALING') {
      await this.prisma.subscription.update({ where: { id: sub.id }, data: { planId: plan.id, pendingPlanId: null } });
      effect = 'immediately (you are on trial)';
    } else if (sub.status === 'CANCELLED') {
      // Coming back: ending the "current period" now makes the next sync
      // start a fresh paid period (and raise its invoice) on the chosen plan.
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { planId: plan.id, pendingPlanId: null, status: 'ACTIVE', cancelAtPeriodEnd: false, cancelledAt: null,
          currentPeriodStart: null, currentPeriodEnd: now },
      });
      effect = 'now (subscription restarted)';
    } else if (sub.planId === plan.id) {
      await this.prisma.subscription.update({ where: { id: sub.id }, data: { pendingPlanId: null } });
      effect = 'no change (already on this plan); any scheduled change was cleared';
    } else {
      await this.prisma.subscription.update({ where: { id: sub.id }, data: { pendingPlanId: plan.id } });
      effect = `at the start of your next billing period (${sub.currentPeriodEnd?.toISOString().slice(0, 10)})`;
    }

    await this.audit.record({
      tenantId, userId, action: 'SUBSCRIPTION_PLAN_CHANGED', resourceType: 'Subscription', resourceId: sub.id,
      previousState: { plan: sub.plan.code, status: sub.status }, newState: { plan: plan.code, effect },
    });
    return { ...(await this.overview(tenantId)), message: `Switching to ${plan.name} ${effect}.` };
  }

  async cancel(tenantId: string, userId: string) {
    const { subscription: sub } = await this.sync(tenantId);
    if (sub.status === 'CANCELLED') throw new ConflictException('Subscription is already cancelled');
    await this.prisma.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: true } });
    await this.audit.record({ tenantId, userId, action: 'SUBSCRIPTION_CANCEL_REQUESTED', resourceType: 'Subscription', resourceId: sub.id });
    return this.overview(tenantId);
  }

  async resume(tenantId: string, userId: string) {
    const { subscription: sub } = await this.sync(tenantId);
    if (sub.status === 'CANCELLED') throw new ConflictException('Subscription has ended; choose a plan to start again');
    if (!sub.cancelAtPeriodEnd) throw new ConflictException('Subscription is not set to cancel');
    await this.prisma.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: false } });
    await this.audit.record({ tenantId, userId, action: 'SUBSCRIPTION_RESUMED', resourceType: 'Subscription', resourceId: sub.id });
    return this.overview(tenantId);
  }

  listInvoices(tenantId: string) {
    return this.prisma.billingInvoice.findMany({ where: { tenantId }, orderBy: { periodStart: 'desc' }, include: { plan: { select: { name: true } } } });
  }

  /** Development only: pay a platform invoice without real money. */
  async simulatePayment(tenantId: string, userId: string, invoiceId: string) {
    if (!this.simulatedPayments) {
      throw new ForbiddenException('Online payment is not available yet. Pay by M-Pesa or bank transfer and the platform team will record it.');
    }
    const inv = await this.prisma.billingInvoice.findFirst({ where: { id: invoiceId, tenantId } });
    if (!inv) throw new NotFoundException('Invoice not found');
    return this.markPaid(inv.id, 'SIMULATED', `SIM-${Date.now()}`, { tenantId, userId });
  }

  /** Records payment of a platform invoice (simulated checkout now; platform admins in Phase 7). */
  async markPaid(invoiceId: string, method: string, reference: string | null, actor: { tenantId?: string; userId?: string; platformAdminId?: string }) {
    const inv = await this.prisma.billingInvoice.findUnique({ where: { id: invoiceId } });
    if (!inv) throw new NotFoundException('Invoice not found');
    const res = await this.prisma.billingInvoice.updateMany({
      where: { id: invoiceId, status: 'OPEN' }, data: { status: 'PAID', paidAt: new Date(), paymentMethod: method, paymentReference: reference },
    });
    if (res.count !== 1) throw new ConflictException(`Invoice is ${inv.status}, not open`);
    await this.audit.record({
      tenantId: inv.tenantId, userId: actor.userId, action: 'BILLING_INVOICE_PAID', resourceType: 'BillingInvoice', resourceId: inv.id,
      newState: { number: inv.number, total: inv.total.toString(), method, reference, platformAdminId: actor.platformAdminId },
    });
    await this.sync(inv.tenantId);
    return this.prisma.billingInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
  }

  // ---- entitlements ---------------------------------------------------------------

  /**
   * Throws 402 when the tenant may not do this right now: subscription
   * ended or unpaid past the grace period, or the plan's limit is reached.
   * Reading data is never blocked — only new activity.
   */
  async assertCan(tenantId: string, what: Entitlement) {
    const { subscription: sub, restricted } = await this.sync(tenantId);
    if (restricted) {
      throw new PaymentRequiredException(sub.status === 'CANCELLED'
        ? 'Your subscription has ended. Choose a plan under Billing to continue; your existing data is still available.'
        : 'Your subscription payment is overdue. Pay the open invoice under Billing to continue; your existing data is still available.');
    }
    const [field, label] = LIMIT_FIELD[what];
    const max = sub.plan[field];
    if (max === null || max === undefined) return;
    const u = await this.usage(tenantId);
    const used = { ISSUE_DOCUMENT: u.documentsThisMonth, ADD_PAYMENT_ACCOUNT: u.paymentAccounts, ADD_LOCATION: u.locations, ADD_USER: u.users }[what];
    if (used >= max) {
      throw new PaymentRequiredException(`Your ${sub.plan.name} plan allows ${max} ${label}. Upgrade under Billing to add more.`);
    }
  }

  /** Worker: keep every subscription current (invoices raised on time even for idle tenants). */
  async syncAll() {
    const subs = await this.prisma.subscription.findMany({ where: { status: { not: 'CANCELLED' } }, select: { tenantId: true } });
    for (const s of subs) {
      try { await this.sync(s.tenantId); }
      catch (e) { this.log.error(`Billing sync failed for ${s.tenantId}: ${e instanceof Error ? e.message : e}`); }
    }
    return subs.length;
  }
}
