import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from '../src/app.module';

// Requires: migrations applied AND `pnpm db:seed` run (permissions + VAT rules).
describe('Invoices (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard) // rate limits are for real traffic, not tests
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    await app.init();
  });
  afterAll(async () => app.close());

  async function tenant(label: string) {
    const email = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const password = 'SuperSecret123!';
    const s = await http().post('/api/v1/auth/signup').send({
      tenantName: `${label} ${Date.now()}`, email, password, fullName: label,
    });
    const l = await http().post('/api/v1/auth/login').send({ tenantSlug: s.body.tenantSlug, email, password });
    const auth = { Authorization: `Bearer ${l.body.accessToken}` };
    const c = await http().post('/api/v1/customers').set(auth).send({ name: `${label} Customer` });
    return { auth, customerId: c.body.id as string };
  }

  const lines = [{ description: 'Cement', quantity: '2', unitPrice: '1000.00', taxCategory: 'STANDARD' }];

  it('calculates VAT server-side and numbers invoices on issue', async () => {
    const t = await tenant('calc');
    const inv = await http().post('/api/v1/invoices').set(t.auth).send({ customerId: t.customerId, lines });
    expect(inv.status).toBe(201);
    expect(inv.body.status).toBe('DRAFT');
    expect(inv.body.number).toBeNull();
    expect(Number(inv.body.total)).toBe(2320);
    expect(inv.body.lines[0].explanation).toContain('rule');

    const issued = await http().post(`/api/v1/invoices/${inv.body.id}/issue`).set(t.auth);
    expect(issued.status).toBe(201);
    expect(issued.body.number).toBe('INV-000001');
  });

  it('issued documents are immutable: cannot be issued twice', async () => {
    const t = await tenant('immut');
    const inv = await http().post('/api/v1/invoices').set(t.auth).send({ customerId: t.customerId, lines });
    await http().post(`/api/v1/invoices/${inv.body.id}/issue`).set(t.auth);
    const again = await http().post(`/api/v1/invoices/${inv.body.id}/issue`).set(t.auth);
    expect(again.status).toBe(409);
  });

  it('credit notes need an issued invoice and cannot exceed its total', async () => {
    const t = await tenant('credit');
    const inv = await http().post('/api/v1/invoices').set(t.auth).send({ customerId: t.customerId, lines });

    const early = await http().post(`/api/v1/invoices/${inv.body.id}/credit-notes`).set(t.auth).send({ lines });
    expect(early.status).toBe(400); // not issued yet

    await http().post(`/api/v1/invoices/${inv.body.id}/issue`).set(t.auth);
    const ok = await http().post(`/api/v1/invoices/${inv.body.id}/credit-notes`).set(t.auth).send({ lines });
    expect(ok.status).toBe(201); // exactly the full amount

    const tooMuch = await http().post(`/api/v1/invoices/${inv.body.id}/credit-notes`).set(t.auth)
      .send({ lines: [{ description: 'x', quantity: '1', unitPrice: '1.00', taxCategory: 'STANDARD' }] });
    expect(tooMuch.status).toBe(400);
  });

  it('PDF download works', async () => {
    const t = await tenant('pdf');
    const inv = await http().post('/api/v1/invoices').set(t.auth).send({ customerId: t.customerId, lines });
    const res = await http().get(`/api/v1/invoices/${inv.body.id}/pdf`).set(t.auth);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
  });

  describe('tenant isolation', () => {
    it("tenant B cannot read tenant A's invoice or customer by ID (IDOR) -> 404", async () => {
      const a = await tenant('iso-a');
      const b = await tenant('iso-b');
      const inv = await http().post('/api/v1/invoices').set(a.auth).send({ customerId: a.customerId, lines });

      expect((await http().get(`/api/v1/invoices/${inv.body.id}`).set(b.auth)).status).toBe(404);
      expect((await http().get(`/api/v1/invoices/${inv.body.id}/pdf`).set(b.auth)).status).toBe(404);
      expect((await http().get(`/api/v1/customers/${a.customerId}`).set(b.auth)).status).toBe(404);
    });

    it("tenant B cannot issue, credit, or invoice against tenant A's records", async () => {
      const a = await tenant('iso2-a');
      const b = await tenant('iso2-b');
      const inv = await http().post('/api/v1/invoices').set(a.auth).send({ customerId: a.customerId, lines });

      expect((await http().post(`/api/v1/invoices/${inv.body.id}/issue`).set(b.auth)).status).toBe(404);
      expect((await http().post(`/api/v1/invoices/${inv.body.id}/credit-notes`).set(b.auth).send({ lines })).status).toBe(404);
      // B trying to bill A's customer:
      expect((await http().post('/api/v1/invoices').set(b.auth).send({ customerId: a.customerId, lines })).status).toBe(404);
    });

    it("lists never include another tenant's documents", async () => {
      const a = await tenant('iso3-a');
      const b = await tenant('iso3-b');
      await http().post('/api/v1/invoices').set(a.auth).send({ customerId: a.customerId, lines });
      const listB = await http().get('/api/v1/invoices').set(b.auth);
      expect(listB.body).toEqual([]);
    });
  });
});
