import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

// Requires: migrations applied AND `pnpm db:seed` run (plans!). test/setup-env.ts
// turns off the billing worker and turns on simulated payments.

type Tenant = { auth: Record<string, string>; tenantId: string; customerId: string };
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

describe('Billing & subscriptions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    await app.init();
    prisma = app.get(PrismaService);
  });
  afterAll(async () => app.close());

  async function tenant(label: string): Promise<Tenant> {
    const email = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const password = 'SuperSecret123!';
    const s = await http().post('/api/v1/auth/signup').send({ tenantName: `${label} ${Date.now()}`, email, password, fullName: label });
    const l = await http().post('/api/v1/auth/login').send({ tenantSlug: s.body.tenantSlug, email, password });
    const auth = { Authorization: `Bearer ${l.body.accessToken}` };
    const me = await http().get('/api/v1/tenants/me').set(auth);
    const c = await http().post('/api/v1/customers').set(auth).send({ name: 'Customer' });
    return { auth, tenantId: me.body.id, customerId: c.body.id };
  }

  const billing = async (t: Tenant) => (await http().get('/api/v1/billing').set(t.auth)).body;
  const issue = async (t: Tenant) => {
    const inv = await http().post('/api/v1/invoices').set(t.auth)
      .send({ customerId: t.customerId, lines: [{ description: 'x', quantity: '1', unitPrice: '10.00', taxCategory: 'ZERO_RATED' }] });
    return http().post(`/api/v1/invoices/${inv.body.id}/issue`).set(t.auth);
  };
  const endTrial = (t: Tenant) => prisma.subscription.update({ where: { tenantId: t.tenantId }, data: { trialEndsAt: ago(1) } });

  it('a new tenant starts a 14-day trial on Growth', async () => {
    const t = await tenant('trial');
    const b = await billing(t);
    expect(b.subscription).toMatchObject({ status: 'TRIALING', plan: { code: 'GROWTH' } });
    expect(b.trialDaysLeft).toBe(14);
    expect(b.restricted).toBe(false);
    expect(b.openInvoices).toEqual([]);
    expect((await http().get('/api/v1/billing/plans').set(t.auth)).body.map((p: any) => p.code)).toEqual(['STARTER', 'GROWTH', 'BUSINESS']);
  });

  it('when the trial ends, a period starts and one platform invoice is raised (with VAT), never twice', async () => {
    const t = await tenant('firstbill');
    await billing(t);
    await endTrial(t);
    const b = await billing(t);
    await billing(t); // syncing again must not bill again
    expect(b.subscription.status).toBe('ACTIVE');
    const invoices = (await http().get('/api/v1/billing/invoices').set(t.auth)).body;
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ status: 'OPEN', amount: '4500', vatAmount: '720', total: '5220' });
    expect(invoices[0].number).toMatch(/^KA-\d{6}$/);
  });

  it('overdue: PAST_DUE but working during grace; blocked after grace; reads always work; paying unblocks', async () => {
    const t = await tenant('overdue');
    await billing(t);
    await endTrial(t);
    await billing(t);
    const [inv] = await prisma.billingInvoice.findMany({ where: { tenantId: t.tenantId } });

    await prisma.billingInvoice.update({ where: { id: inv.id }, data: { dueAt: ago(2) } });
    expect((await billing(t)).subscription.status).toBe('PAST_DUE');
    expect((await issue(t)).status).toBe(201); // grace period

    await prisma.billingInvoice.update({ where: { id: inv.id }, data: { dueAt: ago(8) } });
    expect((await billing(t)).restricted).toBe(true);
    const blocked = await issue(t);
    expect(blocked.status).toBe(402);
    expect(blocked.body.message).toContain('overdue');
    expect((await http().get('/api/v1/invoices').set(t.auth)).status).toBe(200); // data still readable
    expect((await http().post('/api/v1/payments/accounts').set(t.auth).send({ kind: 'MPESA', name: 'P' })).status).toBe(402);

    const paid = await http().post(`/api/v1/billing/invoices/${inv.id}/simulate-payment`).set(t.auth);
    expect(paid.status).toBe(201);
    expect(paid.body).toMatchObject({ status: 'PAID', paymentMethod: 'SIMULATED' });
    expect((await billing(t))).toMatchObject({ restricted: false, subscription: { status: 'ACTIVE' } });
    expect((await issue(t)).status).toBe(201);
    expect((await http().post(`/api/v1/billing/invoices/${inv.id}/simulate-payment`).set(t.auth)).status).toBe(409); // already paid
  });

  it('plan limits: Starter allows 1 payment account and 1 location; the monthly document limit is enforced', async () => {
    const t = await tenant('limits');
    const sw = await http().post('/api/v1/billing/subscription/plan').set(t.auth).send({ planCode: 'STARTER' });
    expect(sw.status).toBe(201);
    expect(sw.body.message).toContain('immediately');

    expect((await http().post('/api/v1/payments/accounts').set(t.auth).send({ kind: 'MPESA', name: 'P1' })).status).toBe(201);
    const second = await http().post('/api/v1/payments/accounts').set(t.auth).send({ kind: 'BANK', name: 'B1' });
    expect(second.status).toBe(402);
    expect(second.body.message).toContain('Starter plan allows 1 payment accounts');
    expect((await http().post('/api/v1/permits/locations').set(t.auth).send({ name: 'L1', county: 'Kisumu' })).status).toBe(201);
    expect((await http().post('/api/v1/permits/locations').set(t.auth).send({ name: 'L2', county: 'Kisumu' })).status).toBe(402);

    // A private one-document plan, so the monthly limit can be hit quickly.
    const tiny = await prisma.plan.upsert({
      where: { code: 'E2E_TINY' }, update: {},
      create: { code: 'E2E_TINY', name: 'Tiny', priceMonthly: '0', maxDocumentsPerMonth: 1, isPublic: false },
    });
    await prisma.subscription.update({ where: { tenantId: t.tenantId }, data: { planId: tiny.id } });
    expect((await issue(t)).status).toBe(201);
    const over = await issue(t);
    expect(over.status).toBe(402);
    expect(over.body.message).toContain('1 documents this month');
  });

  it('changing plan mid-period takes effect at the next period, billed at the new price', async () => {
    const t = await tenant('switch');
    await billing(t);
    await endTrial(t);
    await billing(t);
    const sw = await http().post('/api/v1/billing/subscription/plan').set(t.auth).send({ planCode: 'BUSINESS' });
    expect(sw.body.subscription).toMatchObject({ plan: { code: 'GROWTH' }, pendingPlan: { code: 'BUSINESS' } });

    await prisma.subscription.update({ where: { tenantId: t.tenantId }, data: { currentPeriodEnd: ago(0.01) } });
    const b = await billing(t);
    expect(b.subscription).toMatchObject({ plan: { code: 'BUSINESS' }, pendingPlanId: null });
    const totals = (await http().get('/api/v1/billing/invoices').set(t.auth)).body.map((i: any) => i.total);
    expect(totals).toEqual(['13920', '5220']); // newest first: Business, then Growth
  });

  it('cancel ends at period end; coming back starts a new paid period', async () => {
    const t = await tenant('cancel');
    await billing(t);
    expect((await http().post('/api/v1/billing/subscription/cancel').set(t.auth)).body.subscription.cancelAtPeriodEnd).toBe(true);
    expect((await http().post('/api/v1/billing/subscription/resume').set(t.auth)).body.subscription.cancelAtPeriodEnd).toBe(false);
    await http().post('/api/v1/billing/subscription/cancel').set(t.auth);
    await endTrial(t);
    expect((await billing(t)).subscription.status).toBe('CANCELLED');
    expect((await http().get('/api/v1/billing/invoices').set(t.auth)).body).toEqual([]); // cancelled during trial: never billed
    expect((await issue(t)).status).toBe(402);

    const back = await http().post('/api/v1/billing/subscription/plan').set(t.auth).send({ planCode: 'STARTER' });
    expect(back.body.subscription).toMatchObject({ status: 'ACTIVE', plan: { code: 'STARTER' } });
    expect(back.body.openInvoices).toHaveLength(1);
    expect((await issue(t)).status).toBe(201);
  });

  it('simulated payment is refused unless explicitly enabled', async () => {
    const t = await tenant('nosim');
    await billing(t);
    await endTrial(t);
    await billing(t);
    const [inv] = await prisma.billingInvoice.findMany({ where: { tenantId: t.tenantId } });
    process.env.BILLING_SIMULATED_PAYMENTS = 'false';
    try {
      expect((await http().post(`/api/v1/billing/invoices/${inv.id}/simulate-payment`).set(t.auth)).status).toBe(403);
    } finally {
      process.env.BILLING_SIMULATED_PAYMENTS = 'true';
    }
  });

  it("tenant isolation: B cannot see or pay A's platform invoices", async () => {
    const a = await tenant('iso-a');
    const b = await tenant('iso-b');
    await billing(a);
    await endTrial(a);
    await billing(a);
    const [inv] = await prisma.billingInvoice.findMany({ where: { tenantId: a.tenantId } });
    expect((await http().post(`/api/v1/billing/invoices/${inv.id}/simulate-payment`).set(b.auth)).status).toBe(404);
    expect((await http().get('/api/v1/billing/invoices').set(b.auth)).body).toEqual([]);
    expect((await prisma.billingInvoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('OPEN');
  });
});
