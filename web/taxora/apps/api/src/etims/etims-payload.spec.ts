import { buildQrData, buildSalesPayload, EtimsPayloadError, formatEat, PayloadDocument } from './etims-payload';

const issuedAt = new Date('2026-11-08T12:30:15Z'); // 15:30:15 in Nairobi

function doc(over: Partial<PayloadDocument> = {}): PayloadDocument {
  return {
    type: 'INVOICE', number: 'INV-000007', issueDate: new Date('2026-11-08T00:00:00Z'), issuedAt, notes: null,
    customer: { name: 'Wanjiku Hardware Ltd', kraPin: 'P051234567A' },
    lines: [
      { description: 'Cement', quantity: '2', unitPrice: '1000.00', discount: '100.00', taxCategory: 'STANDARD',
        taxRate: '16', netAmount: '1900.00', taxAmount: '304.00', grossAmount: '2204.00' },
      { description: 'Maize flour', quantity: '3', unitPrice: '200.00', discount: '0', taxCategory: 'ZERO_RATED',
        taxRate: '0', netAmount: '600.00', taxAmount: '0.00', grossAmount: '600.00' },
      { description: 'School fees', quantity: '1', unitPrice: '5000.00', discount: '0', taxCategory: 'EXEMPT',
        taxRate: '0', netAmount: '5000.00', taxAmount: '0.00', grossAmount: '5000.00' },
    ],
    ...over,
  };
}
const ctx = { kraPin: 'P000000001Z', branchId: '00', traderInvoiceNo: 42 };

describe('buildSalesPayload', () => {
  it('maps our tax categories to KRA bands and totals each band', () => {
    const p = buildSalesPayload(doc(), ctx);
    expect(p.itemList.map((i) => i.taxTyCd)).toEqual(['B', 'C', 'A']);
    expect(p.taxblAmtB).toBe(1900);
    expect(p.taxAmtB).toBe(304);
    expect(p.taxblAmtC).toBe(600);
    expect(p.taxblAmtA).toBe(5000);
    expect(p.taxRtB).toBe(16);
    expect(p.totTaxblAmt).toBe(7500);
    expect(p.totTaxAmt).toBe(304);
    expect(p.totAmt).toBe(7804);
    expect(p.totItemCnt).toBe(3);
  });

  it('keeps per-line amounts and discounts exactly as issued', () => {
    const [cement] = buildSalesPayload(doc(), ctx).itemList;
    expect(cement).toMatchObject({ itemSeq: 1, qty: 2, prc: 1000, splyAmt: 2000, dcAmt: 100, taxblAmt: 1900, taxAmt: 304, totAmt: 2204 });
  });

  it('uses the trader invoice number and seller identity from the device', () => {
    const p = buildSalesPayload(doc(), ctx);
    expect(p).toMatchObject({ tin: 'P000000001Z', bhfId: '00', invcNo: 42, orgInvcNo: 0, rcptTyCd: 'S', custTin: 'P051234567A' });
  });

  it('formats dates in East Africa Time', () => {
    const p = buildSalesPayload(doc(), ctx);
    expect(p.cfmDt).toBe('20261108153015');
    expect(p.salesDt).toBe('20261108');
    expect(formatEat(new Date('2026-12-31T22:00:00Z'), false)).toBe('20270101'); // crosses midnight in Nairobi
  });

  it('sends credit notes as refunds that reference the original invoice', () => {
    const p = buildSalesPayload(doc({ type: 'CREDIT_NOTE', number: 'CN-000001' }), { ...ctx, originalTraderInvoiceNo: 41 });
    expect(p.rcptTyCd).toBe('R');
    expect(p.orgInvcNo).toBe(41);
    expect(p.rfdDt).toBe('20261108153015');
  });

  it('refuses a credit note without the original eTIMS number', () => {
    expect(() => buildSalesPayload(doc({ type: 'CREDIT_NOTE' }), ctx)).toThrow(EtimsPayloadError);
  });

  it('sends debit notes as sales and names the original in the remark', () => {
    const p = buildSalesPayload(doc({ type: 'DEBIT_NOTE', number: 'DN-000001' }), { ...ctx, originalNumber: 'INV-000007' });
    expect(p.rcptTyCd).toBe('S');
    expect(p.orgInvcNo).toBe(0);
    expect(p.remark).toContain('Debit note against INV-000007');
  });

  it('treats a blank customer PIN as no PIN', () => {
    const p = buildSalesPayload(doc({ customer: { name: 'Walk-in', kraPin: '  ' } }), ctx);
    expect(p.custTin).toBeNull();
  });

  it('refuses drafts', () => {
    expect(() => buildSalesPayload(doc({ issuedAt: null, number: null }), ctx)).toThrow(EtimsPayloadError);
  });

  it('refuses unknown tax categories instead of guessing a band', () => {
    const bad = doc();
    bad.lines[0].taxCategory = 'LUXURY';
    expect(() => buildSalesPayload(bad, ctx)).toThrow(/No eTIMS tax type/);
  });
});

describe('buildQrData', () => {
  const base = { kraPin: 'P000000001Z', branchId: '00', receiptSignature: 'ABCD1234EFGH5678', cuInvoiceNo: 'KRACU01/42' };

  it('builds the KRA verification link for real receipts', () => {
    expect(buildQrData({ ...base, mode: 'OSCU', qrBaseUrl: 'https://kra.example/verify' }))
      .toBe('https://kra.example/verify?Data=P000000001Z00ABCD1234EFGH5678');
  });

  it('never produces a link for simulated receipts', () => {
    const q = buildQrData({ ...base, mode: 'SIMULATOR', qrBaseUrl: 'https://kra.example/verify' });
    expect(q).toContain('NOT-A-VALID-TAX-RECEIPT');
    expect(q).not.toContain('http');
  });
});
