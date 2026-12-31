import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import * as argon2 from 'argon2';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

// Requires: migrations applied AND `pnpm db:seed` run.

describe('Platform admin (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const adminEmail = `ops-${Date.now()}@platform.test`;
  const adminPassword = 'Platform-Admin-Pass-123';
  let admin: Record<string, string>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.platformAdmin.create({ data: { email: adminEmail, passwordHash: await argon2.hash(adminPassword, { type: argon2.argon2id }) } });
    const l = await http().post('/api/v1/admin/auth/login').send({ email: adminEmail, password: adminPassword });
    expect(l.status).toBe(201);
    admin = { Authorization: `Bearer ${l.body.accessToken}` };
  });
  afterAll(async () => app.close());

  async function tenant(label: string) {
    const email = `${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const password = 'SuperSecret123!';
    const s = await http().post('/api/v1/auth/signup').send({ tenantName: `${label} ${Date.now()}`, email, password, fullName: label });
    expect(s.status).toBe(201); // fail loudly here rather than with undefined IDs later
    const login = () => http().post('/api/v1/auth/login').send({ tenantSlug: s.body.tenantSlug, email, password });
    const l = await login();
    const auth = { Authorization: `Bearer ${l.body.accessToken}` };
    const me = await http().get('/api/v1/tenants/me').set(auth);
    return { auth, slug: s.body.tenantSlug as string, id: me.body.id as string, login };
  }

  it('rejects bad admin credentials the same way for unknown and wrong passwords', async () => {
    const wrong = await http().post('/api/v1/admin/auth/login').send({ email: adminEmail, password: 'nope-nope-nope' });
    const unknown = await http().post('/api/v1/admin/auth/login').send({ email: 'nobody@platform.test', password: 'nope-nope-nope' });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('tenant tokens never reach the admin API, and admin tokens never reach the tenant API', async () => {
    const t = await tenant('sep');
    expect((await http().get('/api/v1/admin/tenants').set(t.auth)).status).toBe(401);
    expect((await http().get('/api/v1/admin/tenants')).status).toBe(401);
    expect((await http().get('/api/v1/invoices').set(admin)).status).toBe(401);
  });

  it('lists and searches tenants; detail shows metadata and counts, never business records', async () => {
    const t = await tenant('Searchable Shop');
    const found = (await http().get(`/api/v1/admin/tenants?search=${encodeURIComponent(t.slug)}`).set(admin)).body;
    expect(found.map((x: any) => x.id)).toEqual([t.id]);
    expect(found[0]._count.users).toBe(1);

    const d = (await http().get(`/api/v1/admin/tenants/${t.id}`).set(admin)).body;
    expect(d).toMatchObject({ id: t.id, status: 'ACTIVE', _count: { users: 1, invoices: 0 } });
    expect(d).not.toHaveProperty('customers');
    expect(d).not.toHaveProperty('invoices');
  });

  it('suspension cuts off the tenant immediately (tokens, login, SCIM) and reactivation restores it; both sides audited', async () => {
    const t = await tenant('suspend');
    const scim = await http().post('/api/v1/api-keys').set(t.auth).send({ name: 'IdP', kind: 'SCIM' });

    const s = await http().post(`/api/v1/admin/tenants/${t.id}/suspend`).set(admin).send({ reason: 'Unpaid for 60 days' });
    expect(s.body).toMatchObject({ status: 'SUSPENDED', suspensionReason: 'Unpaid for 60 days' });
    const blocked = await http().get('/api/v1/invoices').set(t.auth);
    expect(blocked.status).toBe(403);
    expect(blocked.body.message).toContain('suspended');
    expect((await t.login()).status).toBe(403);
    expect((await http().get('/api/v1/scim/v2/Users').set('Authorization', `Bearer ${scim.body.key}`)).status).toBe(403);
    expect((await http().post(`/api/v1/admin/tenants/${t.id}/suspend`).set(admin).send({ reason: 'again' })).status).toBe(409);

    expect((await http().post(`/api/v1/admin/tenants/${t.id}/reactivate`).set(admin)).body.status).toBe('ACTIVE');
    const back = await t.login();
    expect(back.status).toBe(201);
    expect((await http().get('/api/v1/invoices').set({ Authorization: `Bearer ${back.body.accessToken}` })).status).toBe(200);

    const platformLog = (await http().get(`/api/v1/admin/audit?tenantId=${t.id}`).set(admin)).body.map((e: any) => e.action);
    expect(platformLog).toEqual(expect.arrayContaining(['TENANT_SUSPENDED', 'TENANT_REACTIVATED']));
    const tenantLog = await prisma.auditLog.findMany({ where: { tenantId: t.id, action: { startsWith: 'TENANT_' } } });
    expect(tenantLog.map((e) => e.action)).toEqual(expect.arrayContaining(['TENANT_SUSPENDED_BY_PLATFORM', 'TENANT_REACTIVATED_BY_PLATFORM']));
  });

  it('records a tenant payment of a platform invoice', async () => {
    const t = await tenant('paid');
    await http().get('/api/v1/billing').set(t.auth);
    await prisma.subscription.update({ where: { tenantId: t.id }, data: { trialEndsAt: new Date(Date.now() - 86_400_000) } });
    await http().get('/api/v1/billing').set(t.auth);
    const open = (await http().get('/api/v1/admin/billing-invoices?status=OPEN').set(admin)).body.filter((i: any) => i.tenantId === t.id);
    expect(open).toHaveLength(1);

    const paid = await http().post(`/api/v1/admin/billing-invoices/${open[0].id}/mark-paid`).set(admin).send({ method: 'MPESA', reference: 'SKD9XYZ123' });
    expect(paid.body).toMatchObject({ status: 'PAID', paymentMethod: 'MPESA', paymentReference: 'SKD9XYZ123' });
    expect((await http().get('/api/v1/billing').set(t.auth)).body.openInvoices).toEqual([]);
    expect((await http().post(`/api/v1/admin/billing-invoices/${open[0].id}/mark-paid`).set(admin).send({ method: 'MPESA', reference: 'again' })).status).toBe(409);
  });

  it('a deactivated admin is locked out at once', async () => {
    const other = `ops2-${Date.now()}@platform.test`;
    const a = await prisma.platformAdmin.create({ data: { email: other, passwordHash: await argon2.hash(adminPassword) } });
    const l = await http().post('/api/v1/admin/auth/login').send({ email: other, password: adminPassword });
    const h = { Authorization: `Bearer ${l.body.accessToken}` };
    expect((await http().get('/api/v1/admin/tenants').set(h)).status).toBe(200);
    await prisma.platformAdmin.update({ where: { id: a.id }, data: { isActive: false } });
    expect((await http().get('/api/v1/admin/tenants').set(h)).status).toBe(401);
  });
});
