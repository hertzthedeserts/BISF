import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';

// Requires: migrations applied AND `pnpm db:seed` run (permissions + VAT rules).
// test/setup-env.ts turns off rate limits and the eTIMS worker.

type Tenant = { auth: Record<string, string>; customerId: string; mpesaId: string; bankId: string };

describe('Payment reconciliation (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    await app.init();
  });
  afterAll(async () => app.close());

  async function tenant(label: string): Promise<Tenant> {
    const email = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const password = 'SuperSecret123!';
    const s = await http().post('/api/v1/auth/signup').send({ tenantName: `${label} ${Date.now()}`, email, password, fullName: label });
    const l = await http().post('/api/v1/auth/login').send({ tenantSlug: s.body.tenantSlug, email, password });
    const auth = { Authorization: `Bearer ${l.body.accessToken}` };
    const c = await http().post('/api/v1/customers').set(auth).send({ name: 'Wanjiku Hardware Ltd', phone: '0712 345 678' });
    const m = await http().post('/api/v1/payments/accounts').set(auth).send({ kind: 'MPESA', name: 'Paybill 123456', identifier: '123456' });
    const b = await http().post('/api/v1/payments/accounts').set(auth).send({ kind: 'BANK', name: 'Equity current' });
    expect(m.status).toBe(201);
    return { auth, customerId: c.body.id, mpesaId: m.body.id, bankId: b.body.id };
  }

  /** Issues an invoice for `net` KES of zero-rated goods (so total = net, easy to reason about). */
  async function invoice(t: Tenant, net: string) {
    const inv = await http().post('/api/v1/invoices').set(t.auth)
      .send({ customerId: t.customerId, lines: [{ description: 'Maize', quantity: '1', unitPrice: net, taxCategory: 'ZERO_RATED' }] });
    const issued = await http().post(`/api/v1/invoices/${inv.body.id}/issue`).set(t.auth);
    return issued.body as { id: string; number: string };
  }

  let seq = 0;
  function mpesa(rows: { amount: string; ref?: string; party?: string; receipt?: string }[]) {
    const head = 'Receipt No.,Completion Time,Details,Transaction Status,Paid In,Withdrawn,Other Party Info,A/C No.';
    const body = rows.map((r) => [
      r.receipt ?? `RCPT${Date.now()}${seq++}`, '2026-11-08 10:00:00', 'Pay Bill', 'Completed', r.amount, '', r.party ?? 'JOHN DOE', r.ref ?? '',
    ].join(','));
    return Buffer.from([head, ...body].join('\n'));
  }

  const upload = (t: Tenant, accountId: string, buf: Buffer, name = 'statement.csv') =>
    http().post(`/api/v1/payments/accounts/${accountId}/imports`).set(t.auth).attach('file', buf, name);

  const getInvoice = async (t: Tenant, id: string) => (await http().get(`/api/v1/invoices/${id}`).set(t.auth)).body;

  it('auto-matches a payment whose reference names the invoice; the invoice becomes PAID', async () => {
    const t = await tenant('auto');
    const inv = await invoice(t, '1000.00');
    expect((await getInvoice(t, inv.id))).toMatchObject({ paymentStatus: 'UNPAID', balance: '1000.00' });

    const res = await upload(t, t.mpesaId, mpesa([{ amount: '1000.00', ref: inv.number.toLowerCase().replace('-', ' ') }]));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ importedCount: 1, duplicateCount: 0, autoMatchedCount: 1 });

    const after = await getInvoice(t, inv.id);
    expect(after).toMatchObject({ paymentStatus: 'PAID', amountPaid: '1000.00', balance: '0.00' });
    expect(after.payments[0]).toMatchObject({ method: 'AUTO', amount: '1000' });

    const lines = (await http().get('/api/v1/payments/lines').set(t.auth)).body;
    expect(lines[0]).toMatchObject({ status: 'MATCHED', unallocatedAmount: '0.00' });
  });

  it('re-importing the same file is refused; an overlapping statement only adds new lines', async () => {
    const t = await tenant('dedupe');
    const file = mpesa([{ amount: '10.00', receipt: `DUP${Date.now()}A` }, { amount: '20.00', receipt: `DUP${Date.now()}B` }]);
    expect((await upload(t, t.mpesaId, file)).status).toBe(201);
    expect((await upload(t, t.mpesaId, file)).status).toBe(409);

    const text = file.toString() + `\nDUP${Date.now()}C,2026-11-08 11:00:00,Pay Bill,Completed,30.00,,X,`;
    const overlap = await upload(t, t.mpesaId, Buffer.from(text), 'next-week.csv');
    expect(overlap.body).toMatchObject({ importedCount: 1, duplicateCount: 2 });
  });

  it('rejects the wrong kind of file with a clear message', async () => {
    const t = await tenant('badfile');
    const res = await upload(t, t.mpesaId, Buffer.from('Date,Amount\n2026-11-08,5'));
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('Receipt No');
    expect((await http().post(`/api/v1/payments/accounts/${t.mpesaId}/imports`).set(t.auth)).status).toBe(400); // no file
  });

  it('suggests matches without applying them, and a person confirms one', async () => {
    const t = await tenant('suggest');
    const inv = await invoice(t, '750.00');
    await upload(t, t.mpesaId, mpesa([{ amount: '750.00', party: '254712***678 - JOHN KAMAU' }]));

    const [line] = (await http().get('/api/v1/payments/lines?status=UNMATCHED').set(t.auth)).body;
    expect(line.suggestions[0]).toMatchObject({ invoiceId: inv.id, amount: '750.00' });
    expect(line.suggestions[0].reasons).toEqual(expect.arrayContaining(['Amount equals the balance due', "Payer's phone matches the customer"]));
    expect((await getInvoice(t, inv.id)).paymentStatus).toBe('UNPAID'); // nothing applied yet

    const ok = await http().post(`/api/v1/payments/lines/${line.id}/allocations`).set(t.auth).send({ invoiceId: inv.id, amount: '750.00' });
    expect(ok.status).toBe(201);
    expect((await getInvoice(t, inv.id)).paymentStatus).toBe('PAID');
  });

  it('supports part-payments and splitting one payment across invoices, never over-allocating', async () => {
    const t = await tenant('split');
    const a = await invoice(t, '600.00');
    const b = await invoice(t, '600.00');
    await upload(t, t.bankId, Buffer.from('Date,Narration,Credit\n08/11/2026,EFT from Wanjiku,1000.00'), 'bank.csv');
    const [line] = (await http().get('/api/v1/payments/lines').set(t.auth)).body;
    const alloc = (invoiceId: string, amount: string) =>
      http().post(`/api/v1/payments/lines/${line.id}/allocations`).set(t.auth).send({ invoiceId, amount });

    expect((await alloc(a.id, '700.00')).status).toBe(400); // more than A owes
    expect((await alloc(a.id, '600.00')).status).toBe(201);
    expect((await alloc(b.id, '500.00')).status).toBe(400); // only 400 left on the line
    expect((await alloc(b.id, '400.00')).status).toBe(201);

    expect(await getInvoice(t, b.id)).toMatchObject({ paymentStatus: 'PARTIALLY_PAID', balance: '200.00' });
    const [after] = (await http().get('/api/v1/payments/lines').set(t.auth)).body;
    expect(after).toMatchObject({ status: 'MATCHED', unallocatedAmount: '0.00' });

    // Undo frees both sides again.
    const allocationId = after.allocations.find((x: any) => x.invoiceId === b.id).id;
    expect((await http().delete(`/api/v1/payments/allocations/${allocationId}`).set(t.auth)).status).toBe(200);
    expect((await getInvoice(t, b.id)).paymentStatus).toBe('UNPAID');
    const [undone] = (await http().get('/api/v1/payments/lines').set(t.auth)).body;
    expect(undone).toMatchObject({ status: 'PARTIAL', unallocatedAmount: '400.00' });
  });

  it('issued credit notes reduce what is owed', async () => {
    const t = await tenant('credit');
    const inv = await invoice(t, '1000.00');
    const cn = await http().post(`/api/v1/invoices/${inv.id}/credit-notes`).set(t.auth)
      .send({ lines: [{ description: 'Returned', quantity: '1', unitPrice: '400.00', taxCategory: 'ZERO_RATED' }] });
    await http().post(`/api/v1/invoices/${cn.body.id}/issue`).set(t.auth);
    expect(await getInvoice(t, inv.id)).toMatchObject({ creditedAmount: '400.00', balance: '600.00', paymentStatus: 'UNPAID' });
    expect((await getInvoice(t, cn.body.id)).paymentStatus).toBeNull(); // credit notes aren't payable
  });

  it('drafts cannot be paid, and ignored lines cannot be allocated until un-ignored', async () => {
    const t = await tenant('rules');
    const draft = await http().post('/api/v1/invoices').set(t.auth)
      .send({ customerId: t.customerId, lines: [{ description: 'x', quantity: '1', unitPrice: '10.00', taxCategory: 'ZERO_RATED' }] });
    const inv = await invoice(t, '10.00');
    await upload(t, t.mpesaId, mpesa([{ amount: '10.00', party: 'OWNER' }]));
    const [line] = (await http().get('/api/v1/payments/lines').set(t.auth)).body;

    expect((await http().post(`/api/v1/payments/lines/${line.id}/allocations`).set(t.auth).send({ invoiceId: draft.body.id, amount: '10.00' })).status).toBe(400);
    expect((await http().post(`/api/v1/payments/lines/${line.id}/ignore`).set(t.auth).send({ reason: 'Owner top-up' })).status).toBe(201);
    expect((await http().post(`/api/v1/payments/lines/${line.id}/allocations`).set(t.auth).send({ invoiceId: inv.id, amount: '10.00' })).status).toBe(400);
    expect((await http().post(`/api/v1/payments/lines/${line.id}/unignore`).set(t.auth)).status).toBe(201);
    expect((await http().post(`/api/v1/payments/lines/${line.id}/allocations`).set(t.auth).send({ invoiceId: inv.id, amount: '10.00' })).status).toBe(201);
  });

  it('summary reports unallocated money and what customers still owe', async () => {
    const t = await tenant('summary');
    await invoice(t, '500.00');
    await upload(t, t.mpesaId, mpesa([{ amount: '120.00' }]));
    const s = (await http().get('/api/v1/payments/summary').set(t.auth)).body;
    expect(s).toMatchObject({ unallocatedAmount: '120.00', openDocuments: 1, outstandingAmount: '500.00' });
    expect(s.lines.UNMATCHED).toBe(1);
  });

  describe('tenant isolation', () => {
    it("tenant B cannot import into, read, or allocate tenant A's payments, or pay A's invoices", async () => {
      const a = await tenant('iso-a');
      const b = await tenant('iso-b');
      const aInv = await invoice(a, '100.00');
      const bInv = await invoice(b, '100.00');
      await upload(a, a.mpesaId, mpesa([{ amount: '100.00' }]));
      await upload(b, b.mpesaId, mpesa([{ amount: '100.00' }]));
      const [aLine] = (await http().get('/api/v1/payments/lines').set(a.auth)).body;
      const [bLine] = (await http().get('/api/v1/payments/lines').set(b.auth)).body;

      expect((await upload(b, a.mpesaId, mpesa([{ amount: '1.00' }]))).status).toBe(404);
      expect((await http().get('/api/v1/payments/lines').set(b.auth)).body.map((l: any) => l.id)).toEqual([bLine.id]);
      expect((await http().get('/api/v1/payments/accounts').set(b.auth)).body.map((x: any) => x.id).sort()).toEqual([b.bankId, b.mpesaId].sort());

      // B's line onto A's invoice, and A's line onto B's invoice: both 404.
      expect((await http().post(`/api/v1/payments/lines/${bLine.id}/allocations`).set(b.auth).send({ invoiceId: aInv.id, amount: '100.00' })).status).toBe(404);
      expect((await http().post(`/api/v1/payments/lines/${aLine.id}/allocations`).set(b.auth).send({ invoiceId: bInv.id, amount: '100.00' })).status).toBe(404);
      expect((await http().post(`/api/v1/payments/lines/${aLine.id}/ignore`).set(b.auth).send({ reason: 'x' })).status).toBe(404);

      // A's own allocation can't be removed by B.
      const ok = await http().post(`/api/v1/payments/lines/${aLine.id}/allocations`).set(a.auth).send({ invoiceId: aInv.id, amount: '100.00' });
      expect((await http().delete(`/api/v1/payments/allocations/${ok.body.id}`).set(b.auth)).status).toBe(404);
      expect((await getInvoice(a, aInv.id)).paymentStatus).toBe('PAID');

      // Suggestions never point at another tenant's invoices.
      const bOpen = (await http().get('/api/v1/payments/open-documents').set(b.auth)).body.map((x: any) => x.id);
      expect(bOpen).toEqual([bInv.id]);
    });
  });
});
