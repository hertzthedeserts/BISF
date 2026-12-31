import { calculateDocument, calculateLine, resolveRule, TaxCalculationError, TaxRuleInput } from './tax-engine';

const rule = (over: Partial<TaxRuleInput>): TaxRuleInput => ({
  id: 'r1',
  category: 'STANDARD',
  rate: '16',
  effectiveFrom: new Date('2020-01-01'),
  effectiveUntil: null,
  status: 'ACTIVE',
  ...over,
});

const RULES: TaxRuleInput[] = [
  rule({ id: 'std', category: 'STANDARD', rate: '16' }),
  rule({ id: 'zero', category: 'ZERO_RATED', rate: '0' }),
  rule({ id: 'exempt', category: 'EXEMPT', rate: '0' }),
];
const ON = new Date('2026-06-01');

describe('tax engine', () => {
  it('calculates standard-rated VAT', () => {
    const r = calculateLine({ description: 'x', quantity: '2', unitPrice: '1000', taxCategory: 'STANDARD' }, RULES[0]);
    expect(r.netAmount).toBe('2000.00');
    expect(r.taxAmount).toBe('320.00');
    expect(r.grossAmount).toBe('2320.00');
  });

  it('applies discounts before VAT', () => {
    const r = calculateLine(
      { description: 'x', quantity: '2', unitPrice: '1000', discount: '100', taxCategory: 'STANDARD' },
      RULES[0],
    );
    expect(r.netAmount).toBe('1900.00');
    expect(r.taxAmount).toBe('304.00');
  });

  it('zero-rated and exempt lines carry no VAT', () => {
    const z = calculateLine({ description: 'x', quantity: '1', unitPrice: '500', taxCategory: 'ZERO_RATED' }, RULES[1]);
    const e = calculateLine({ description: 'x', quantity: '1', unitPrice: '500', taxCategory: 'EXEMPT' }, RULES[2]);
    expect(z.taxAmount).toBe('0.00');
    expect(e.taxAmount).toBe('0.00');
  });

  it('avoids floating-point error (0.1 + 0.2 style cases)', () => {
    const r = calculateLine({ description: 'x', quantity: '3', unitPrice: '0.10', taxCategory: 'STANDARD' }, RULES[0]);
    expect(r.netAmount).toBe('0.30');
    expect(r.taxAmount).toBe('0.05'); // 0.048 rounds half-up to 0.05
  });

  it('rounds half up per line and totals equal the sum of printed lines', () => {
    const doc = calculateDocument(
      [
        { description: 'a', quantity: '1', unitPrice: '10.03', taxCategory: 'STANDARD' }, // tax 1.6048 -> 1.60
        { description: 'b', quantity: '1', unitPrice: '10.03', taxCategory: 'STANDARD' },
      ],
      RULES,
      ON,
    );
    expect(doc.lines.map((l) => l.taxAmount)).toEqual(['1.60', '1.60']);
    expect(doc.totals.taxTotal).toBe('3.20');
    expect(doc.totals.total).toBe('23.26');
  });

  it('is deterministic', () => {
    const input = [{ description: 'a', quantity: '7', unitPrice: '13.37', taxCategory: 'STANDARD' as const }];
    expect(calculateDocument(input, RULES, ON)).toEqual(calculateDocument(input, RULES, ON));
  });

  it('picks the rule version effective on the document date', () => {
    const versions = [
      rule({ id: 'old', rate: '14', effectiveFrom: new Date('2020-01-01'), effectiveUntil: new Date('2025-01-01') }),
      rule({ id: 'new', rate: '16', effectiveFrom: new Date('2025-01-01') }),
    ];
    expect(resolveRule(versions, 'STANDARD', new Date('2024-06-01')).id).toBe('old');
    expect(resolveRule(versions, 'STANDARD', new Date('2025-06-01')).id).toBe('new');
  });

  it('ignores retired rules and errors when no rule applies', () => {
    expect(() => resolveRule([rule({ status: 'RETIRED' })], 'STANDARD', ON)).toThrow(TaxCalculationError);
    expect(() => resolveRule(RULES, 'STANDARD', new Date('2010-01-01'))).toThrow(TaxCalculationError);
  });

  it('rejects invalid input', () => {
    const bad = (o: object) => () =>
      calculateLine({ description: 'x', quantity: '1', unitPrice: '10', taxCategory: 'STANDARD', ...o }, RULES[0]);
    expect(bad({ quantity: '0' })).toThrow(TaxCalculationError);
    expect(bad({ unitPrice: '-1' })).toThrow(TaxCalculationError);
    expect(bad({ discount: '-1' })).toThrow(TaxCalculationError);
    expect(bad({ discount: '11' })).toThrow(TaxCalculationError);
    expect(() => calculateDocument([], RULES, ON)).toThrow(TaxCalculationError);
  });

  it('explanation records the rule used', () => {
    const r = calculateLine({ description: 'x', quantity: '1', unitPrice: '100', taxCategory: 'STANDARD' }, RULES[0]);
    expect(r.explanation).toContain('rule std');
  });
});
