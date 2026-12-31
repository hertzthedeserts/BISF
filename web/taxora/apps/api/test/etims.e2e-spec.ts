import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { EtimsService } from '../src/etims/etims.service';
import { ETIMS_ADAPTERS, EtimsError, DeviceCredentials, SalesPayload } from '../src/etims/etims.types';
import { SimulatorAdapter } from '../src/etims/adapters/simulator.adapter';

// Requires: migrations applied AND `pnpm db:seed` run (permissions + VAT rules).
// test/setup-env.ts turns off rate limits and the background worker.

type Tenant = { auth: Record<string, string>; customerId: string };

/** The simulator, plus a queue of errors to throw on the next submissions. */
class ScriptedControlUnit extends SimulatorAdapter {
  failures: EtimsError[] = [];
  async submitSale(creds: DeviceCredentials, payload: SalesPayload) {
    const next = this.failures.shift();
    if (next) throw next;
    return super.submitSale(creds, payload);
  }
}

describe('eTIMS (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let etims: EtimsService;
  const cu = new ScriptedControlUnit();
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true })
      .overrideProvider(ETIMS_ADAPTERS)
      .useValue({ SIMULATOR: cu, OSCU: { mode: 'OSCU', isAvailable: () => false } })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    await app.init();
    prisma = app.get(PrismaService);
    etims = app.get(EtimsService);
  });
  afterAll(async () => app.close());
  beforeEach(() => { cu.failures = []; });

  async function tenant(label: string, withDevice = true): Promise<Tenant> {
    const email = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const password = 'SuperSecret123!';
    const s = await http().post('/api/v1/auth/signup').send({ tenantName: `${label} ${Date.now()}`, email, password, fullName: label });
    const l = await http().post('/api/v1/auth/login').send({ tenantSlug: s.body.tenantSlug, email, password });
    const auth = { Authorization: `Bearer ${l.body.accessToken}` };
    const c = await http().post('/api/v1/customers').set(auth).send({ name: `${label} Customer`, kraPin: 'P051234567A' });
    if (withDevice) {
      expect((await http().put('/api/v1/etims/device').set(auth)
        .send({ mode: 'SIMULATOR', kraPin: 'P000000001Z', deviceSerial: `SER-${label}-${Date.now()}` })).status).toBe(200);
      expect((await http().post('/api/v1/etims/device/initialize').set(auth)).status).toBe(201);
    }
    return { auth, customerId: c.body.id as string };
  }

  const lines = [{ description: 'Cement', quantity: '2', unitPrice: '1000.00', taxCategory: 'STANDARD' }];

  async function issueInvoice(t: Tenant) {
    const inv = await http().post('/api/v1/invoices').set(t.auth).send({ customerId: t.customerId, lines });
    return http().post(`/api/v1/invoices/${inv.body.id}/issue`).set(t.auth);
  }

  async function makeDue(invoiceId: string) {
    await prisma.etimsSubmission.update({ where: { invoiceId }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
  }

  it('without a device, issuing works and the document stays NOT_SUBMITTED', async () => {
    const t = await tenant('nodevice', false);
    const issued = await issueInvoice(t);
    expect(issued.status).toBe(201);
    expect(issued.body.etimsStatus).toBe('NOT_SUBMITTED');
    expect(issued.body.etimsSubmission).toBeNull();
  });

  it('device setup returns status but never the communication key', async () => {
    const t = await tenant('device');
    const res = await http().get('/api/v1/etims/device').set(t.auth);
    expect(res.status).toBe(200);
    expect(res.body.device).toMatchObject({ mode: 'SIMULATOR', status: 'ACTIVE', kraPin: 'P000000001Z', branchId: '00', hasCmcKey: false });
    expect(res.body.device.sdcId).toMatch(/^SIMCU/);
    expect(JSON.stringify(res.body)).not.toContain('cmcKeyEncrypted');
    expect(res.body.availableModes).toEqual(['SIMULATOR']);
  });

  it('validates device input and refuses modes this server cannot use', async () => {
    const t = await tenant('validate', false);
    const bad = await http().put('/api/v1/etims/device').set(t.auth).send({ mode: 'SIMULATOR', kraPin: '12345', deviceSerial: 'S1' });
    expect(bad.status).toBe(400);
    const oscu = await http().put('/api/v1/etims/device').set(t.auth).send({ mode: 'OSCU', kraPin: 'P000000001Z', deviceSerial: 'S1' });
    expect(oscu.status).toBe(400);
    expect(oscu.body.message).toContain('not available');
  });

  it('issuing submits immediately and stores the receipt; numbers increase per device', async () => {
    const t = await tenant('submit');
    const first = await issueInvoice(t);
    expect(first.body.etimsStatus).toBe('SUBMITTED');
    const r = first.body.etimsSubmission;
    expect(r).toMatchObject({ status: 'SUBMITTED', mode: 'SIMULATOR', traderInvoiceNo: 1, receiptNo: 1, attempts: 1 });
    expect(r.cuInvoiceNo).toBe(`${r.sdcId}/1`);
    expect(r.receiptSignature).toHaveLength(16);
    expect(r.qrData).toContain('NOT-A-VALID-TAX-RECEIPT');
    expect(r).not.toHaveProperty('requestPayload'); // payloads only via the eTIMS endpoint

    const second = await issueInvoice(t);
    expect(second.body.etimsSubmission.traderInvoiceNo).toBe(2);

    const pdf = await http().get(`/api/v1/invoices/${first.body.id}/pdf`).set(t.auth);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('credit notes are sent as refunds that reference the original', async () => {
    const t = await tenant('refund');
    const inv = await issueInvoice(t);
    const cn = await http().post(`/api/v1/invoices/${inv.body.id}/credit-notes`).set(t.auth).send({ lines });
    const issued = await http().post(`/api/v1/invoices/${cn.body.id}/issue`).set(t.auth);
    expect(issued.body.etimsStatus).toBe('SUBMITTED');

    const detail = await http().get(`/api/v1/etims/submissions/${cn.body.id}`).set(t.auth);
    expect(detail.status).toBe(200);
    expect(detail.body.requestPayload).toMatchObject({ rcptTyCd: 'R', orgInvcNo: inv.body.etimsSubmission.traderInvoiceNo });
  });

  it('a temporary outage leaves the document issued and PENDING; the worker retries it', async () => {
    const t = await tenant('outage');
    cu.failures.push(new EtimsError('Could not reach KRA eTIMS (timed out)', true));
    const issued = await issueInvoice(t);
    expect(issued.status).toBe(201);
    expect(issued.body.status).toBe('ISSUED');
    expect(issued.body.etimsStatus).toBe('PENDING');
    expect(issued.body.etimsSubmission).toMatchObject({ attempts: 1, lastError: expect.stringContaining('timed out') });

    // Not due yet: the worker must leave it alone.
    await etims.processDue();
    expect((await prisma.etimsSubmission.findUnique({ where: { invoiceId: issued.body.id } }))!.status).toBe('PENDING');

    await makeDue(issued.body.id);
    await etims.processDue();
    const after = await http().get(`/api/v1/invoices/${issued.body.id}`).set(t.auth);
    expect(after.body.etimsStatus).toBe('SUBMITTED');
    expect(after.body.etimsSubmission).toMatchObject({ attempts: 2, lastError: null, traderInvoiceNo: 1 }); // same number on retry
  });

  it('a permanent rejection goes straight to FAILED and can be retried manually', async () => {
    const t = await tenant('reject');
    cu.failures.push(new EtimsError('KRA eTIMS error 910: invalid data', false));
    const issued = await issueInvoice(t);
    expect(issued.body.etimsStatus).toBe('FAILED');
    expect(issued.body.etimsSubmission.lastError).toContain('910');

    const failedList = await http().get('/api/v1/etims/submissions?status=FAILED').set(t.auth);
    expect(failedList.body.map((s: any) => s.invoiceId)).toEqual([issued.body.id]);

    const retried = await http().post(`/api/v1/etims/submissions/${issued.body.id}/retry`).set(t.auth);
    expect(retried.status).toBe(201);
    expect(retried.body.status).toBe('SUBMITTED');

    const again = await http().post(`/api/v1/etims/submissions/${issued.body.id}/retry`).set(t.auth);
    expect(again.status).toBe(409);
  });

  it('a credit note waits until KRA has accepted its invoice', async () => {
    const t = await tenant('waits');
    cu.failures.push(new EtimsError('timeout', true));
    const inv = await issueInvoice(t); // PENDING
    const cn = await http().post(`/api/v1/invoices/${inv.body.id}/credit-notes`).set(t.auth).send({ lines });
    const cnIssued = await http().post(`/api/v1/invoices/${cn.body.id}/issue`).set(t.auth);
    expect(cnIssued.body.etimsStatus).toBe('PENDING');
    expect(cnIssued.body.etimsSubmission.attempts).toBe(0); // waiting is not a failed attempt
    expect(cnIssued.body.etimsSubmission.lastError).toContain('Waiting for original invoice');

    await makeDue(inv.body.id);
    await etims.processDue(); // invoice goes through
    await makeDue(cn.body.id);
    await etims.processDue(); // then the credit note
    const after = await http().get(`/api/v1/invoices/${cn.body.id}`).set(t.auth);
    expect(after.body.etimsStatus).toBe('SUBMITTED');
  });

  it('the device cannot be swapped while documents are still queued', async () => {
    const t = await tenant('swap');
    cu.failures.push(new EtimsError('timeout', true));
    await issueInvoice(t);
    const res = await http().put('/api/v1/etims/device').set(t.auth)
      .send({ mode: 'SIMULATOR', kraPin: 'P000000002Z', deviceSerial: 'OTHER' });
    expect(res.status).toBe(409);
  });

  describe('tenant isolation', () => {
    it("tenant B cannot see or retry tenant A's submissions (IDOR) and lists stay separate", async () => {
      const a = await tenant('iso-a');
      const b = await tenant('iso-b');
      cu.failures.push(new EtimsError('rejected', false));
      const inv = await issueInvoice(a); // FAILED, so retry would be allowed for A

      expect((await http().get(`/api/v1/etims/submissions/${inv.body.id}`).set(b.auth)).status).toBe(404);
      expect((await http().post(`/api/v1/etims/submissions/${inv.body.id}/retry`).set(b.auth)).status).toBe(404);
      expect((await http().get('/api/v1/etims/submissions').set(b.auth)).body).toEqual([]);

      const aDevice = (await http().get('/api/v1/etims/device').set(a.auth)).body.device;
      const bDevice = (await http().get('/api/v1/etims/device').set(b.auth)).body.device;
      expect(aDevice.id).not.toBe(bDevice.id);

      // A's submission is untouched by B's attempts.
      expect((await prisma.etimsSubmission.findUnique({ where: { invoiceId: inv.body.id } }))!.status).toBe('FAILED');
    });
  });
});
