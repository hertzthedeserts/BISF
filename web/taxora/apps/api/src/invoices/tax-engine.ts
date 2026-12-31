import Decimal from 'decimal.js';

// Pure, deterministic VAT calculation. No database, no clock, no globals:
// everything it needs is passed in, so the same input always gives the
// same output and every figure can be explained.
//
// Conventions (documented in docs/INVOICING.md):
//  - unitPrice is VAT-EXCLUSIVE
//  - discount is an absolute amount per line (not a percentage)
//  - each line is rounded to 2dp, ROUND_HALF_UP; document totals are the
//    sum of the rounded lines (so printed lines always add up to totals)

export type TaxCategory = 'STANDARD' | 'ZERO_RATED' | 'EXEMPT';

export interface TaxRuleInput {
  id: string;
  category: TaxCategory;
  rate: string; // percent, e.g. "16"
  effectiveFrom: Date;
  effectiveUntil: Date | null;
  status: 'ACTIVE' | 'RETIRED';
}

export interface LineInput {
  description: string;
  quantity: string;
  unitPrice: string;
  discount?: string;
  taxCategory: TaxCategory;
}

export interface LineResult {
  description: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  taxCategory: TaxCategory;
  taxRuleId: string;
  taxRate: string;
  netAmount: string;
  taxAmount: string;
  grossAmount: string;
  explanation: string;
}

export interface DocumentTotals {
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
}

export class TaxCalculationError extends Error {}

const D = (v: string | number) => new Decimal(v);
const round2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export function resolveRule(
  rules: TaxRuleInput[],
  category: TaxCategory,
  on: Date,
): TaxRuleInput {
  const candidates = rules
    .filter(
      (r) =>
        r.status === 'ACTIVE' &&
        r.category === category &&
        r.effectiveFrom <= on &&
        (r.effectiveUntil === null || on < r.effectiveUntil),
    )
    .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime());
  if (!candidates.length) {
    throw new TaxCalculationError(
      `No active tax rule for category ${category} on ${on.toISOString().slice(0, 10)}`,
    );
  }
  return candidates[0];
}

export function calculateLine(line: LineInput, rule: TaxRuleInput): LineResult {
  const qty = D(line.quantity);
  const price = D(line.unitPrice);
  const discount = D(line.discount ?? '0');

  if (qty.lte(0)) throw new TaxCalculationError('Quantity must be greater than zero');
  if (price.lt(0)) throw new TaxCalculationError('Unit price cannot be negative');
  if (discount.lt(0)) throw new TaxCalculationError('Discount cannot be negative');

  const gross0 = round2(qty.mul(price));
  if (discount.gt(gross0)) throw new TaxCalculationError('Discount cannot exceed the line amount');

  const net = round2(gross0.minus(discount));
  const rate = D(rule.rate);
  const tax = round2(net.mul(rate).div(100));
  const gross = net.plus(tax);

  const explanation =
    `${qty.toString()} × ${price.toFixed(2)} = ${gross0.toFixed(2)}` +
    (discount.gt(0) ? `; − discount ${discount.toFixed(2)} = ${net.toFixed(2)} net` : `; net ${net.toFixed(2)}`) +
    `; ${line.taxCategory} @ ${rate.toString()}% = VAT ${tax.toFixed(2)}` +
    `; line total ${gross.toFixed(2)} [rule ${rule.id}]`;

  return {
    description: line.description,
    quantity: qty.toString(),
    unitPrice: price.toFixed(2),
    discount: discount.toFixed(2),
    taxCategory: line.taxCategory,
    taxRuleId: rule.id,
    taxRate: rate.toString(),
    netAmount: net.toFixed(2),
    taxAmount: tax.toFixed(2),
    grossAmount: gross.toFixed(2),
    explanation,
  };
}

export function calculateDocument(
  lines: LineInput[],
  rules: TaxRuleInput[],
  on: Date,
): { lines: LineResult[]; totals: DocumentTotals } {
  if (!lines.length) throw new TaxCalculationError('A document needs at least one line');

  const results = lines.map((l) => calculateLine(l, resolveRule(rules, l.taxCategory, on)));

  const sum = (f: (r: LineResult) => string) =>
    results.reduce((acc, r) => acc.plus(f(r)), D(0));

  const subtotal = sum((r) => r.netAmount);
  const taxTotal = sum((r) => r.taxAmount);
  const discountTotal = sum((r) => r.discount);

  return {
    lines: results,
    totals: {
      subtotal: subtotal.toFixed(2),
      discountTotal: discountTotal.toFixed(2),
      taxTotal: taxTotal.toFixed(2),
      total: subtotal.plus(taxTotal).toFixed(2),
    },
  };
}
