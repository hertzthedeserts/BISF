import { autoAllocations, docKeys, nameTokens, OpenDoc, PaymentLine, phonesMatch, suggest } from './matcher';

const doc = (number: string, balance: string, over: Partial<OpenDoc> = {}): OpenDoc => ({
  id: `id-${number}`, number, currency: 'KES', balance, issueDate: new Date('2026-11-01'),
  customer: { name: 'Wanjiku Hardware Ltd', phone: '254712345678' }, ...over,
});
const line = (over: Partial<PaymentLine> = {}): PaymentLine => ({
  amount: '1000.00', allocated: '0', currency: 'KES', reference: null, description: null,
  counterpartyName: null, counterpartyPhone: null, ...over,
});

describe('docKeys', () => {
  it('recognises the ways payers type invoice numbers', () => {
    expect(docKeys('INV-000012')).toEqual(['INV:12']);
    expect(docKeys('inv 12, inv#13 and DN-000002')).toEqual(['INV:12', 'INV:13', 'DN:2']);
    expect(docKeys('INV000012')).toEqual(['INV:12']);
  });
  it('ignores credit notes, embedded words and bare numbers', () => {
    expect(docKeys('CN-000001')).toEqual([]);
    expect(docKeys('INVOICE 12')).toEqual([]);
    expect(docKeys('12')).toEqual([]);
    expect(docKeys(null)).toEqual([]);
  });
});

describe('autoAllocations (only when the payer named the document)', () => {
  const docs = [doc('INV-000012', '1000.00'), doc('INV-000013', '300.00'), doc('DN-000002', '50.00')];

  it('pays the named invoice in full', () => {
    expect(autoAllocations(line({ reference: 'inv 12' }), docs)).toEqual([
      { invoiceId: 'id-INV-000012', number: 'INV-000012', amount: '1000.00', score: 100, reasons: ['Reference names INV-000012'] },
    ]);
  });

  it('part-pays when the payment is smaller than the balance', () => {
    expect(autoAllocations(line({ amount: '400', reference: 'INV-000012' }), docs)[0].amount).toBe('400.00');
  });

  it('splits one payment across several named documents, in the order named', () => {
    const r = autoAllocations(line({ amount: '320', reference: 'INV 13 + DN 2' }), docs);
    expect(r.map((p) => [p.number, p.amount])).toEqual([['INV-000013', '300.00'], ['DN-000002', '20.00']]);
  });

  it('leaves an overpayment partly unallocated rather than inventing a target', () => {
    const r = autoAllocations(line({ amount: '1500', reference: 'INV-000013' }), docs);
    expect(r.map((p) => p.amount)).toEqual(['300.00']);
  });

  it('does nothing without a named document, or for another currency', () => {
    expect(autoAllocations(line({ amount: '1000.00' }), docs)).toEqual([]); // exact amount alone is not enough
    expect(autoAllocations(line({ reference: 'INV-12', currency: 'USD' }), docs)).toEqual([]);
    expect(autoAllocations(line({ reference: 'INV-999' }), docs)).toEqual([]);
  });

  it('only allocates what is left on the line', () => {
    expect(autoAllocations(line({ amount: '1000', allocated: '1000', reference: 'INV 12' }), docs)).toEqual([]);
  });
});

describe('phonesMatch / nameTokens', () => {
  it('matches through Safaricom masking but not on mismatching digits', () => {
    expect(phonesMatch('254712***678', '254712345678')).toBe(true);
    expect(phonesMatch('254712***679', '254712345678')).toBe(false);
    expect(phonesMatch('254*********', '254712345678')).toBe(false); // too little to go on
    expect(phonesMatch(null, '254712345678')).toBe(false);
  });
  it('ignores generic business words', () => {
    expect([...nameTokens('Wanjiku Hardware Ltd')]).toEqual(['WANJIKU']);
  });
});

describe('suggest', () => {
  it('suggests an exact-amount match', () => {
    const s = suggest(line({ amount: '300.00' }), [doc('INV-000012', '1000.00'), doc('INV-000013', '300.00')]);
    expect(s[0]).toMatchObject({ number: 'INV-000013', amount: '300.00' });
    expect(s[0].reasons).toContain('Amount equals the balance due');
  });

  it('suggests a part-payment only with the payer’s phone', () => {
    const docs = [doc('INV-000012', '5000.00')];
    expect(suggest(line({ amount: '1000', counterpartyPhone: '254712***678' }), docs)[0]).toMatchObject({ amount: '1000.00' });
    expect(suggest(line({ amount: '1000' }), docs)).toEqual([]);
  });

  it('never suggests on a name alone', () => {
    expect(suggest(line({ amount: '1000', counterpartyName: 'JOHN WANJIKU' }), [doc('INV-000012', '5000.00')])).toEqual([]);
  });

  it('ranks stronger evidence first, then older invoices', () => {
    const docs = [
      doc('INV-000020', '1000.00', { issueDate: new Date('2026-11-05'), customer: { name: 'Other Co', phone: null } }),
      doc('INV-000021', '1000.00', { issueDate: new Date('2026-11-03'), customer: { name: 'Other Co', phone: null } }),
      doc('INV-000022', '1000.00', { issueDate: new Date('2026-11-09') }),
    ];
    const s = suggest(line({ amount: '1000', counterpartyName: 'JOHN WANJIKU', counterpartyPhone: '254712***678' }), docs);
    expect(s.map((p) => p.number)).toEqual(['INV-000022', 'INV-000021', 'INV-000020']);
  });
});
