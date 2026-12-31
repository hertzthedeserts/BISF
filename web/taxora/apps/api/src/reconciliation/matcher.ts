import Decimal from 'decimal.js';

// Decides which open documents a payment belongs to. Pure functions, unit
// tested (matcher.spec.ts). Money rule: we only ever apply a payment
// automatically when the payer named the document; everything else is a
// suggestion a person confirms.

export interface OpenDoc {
  id: string;
  number: string;            // INV-000012 / DN-000003
  currency: string;
  balance: Decimal.Value;    // what is still owed, > 0
  issueDate: Date;
  customer: { name: string; phone: string | null }; // phone normalized to 2547XXXXXXXX
}

export interface PaymentLine {
  amount: Decimal.Value;      // full line amount
  allocated: Decimal.Value;   // already allocated
  currency: string;
  reference: string | null;
  description: string | null;
  counterpartyName: string | null;
  counterpartyPhone: string | null;
}

export interface Proposal {
  invoiceId: string;
  number: string;
  amount: string;  // 2dp, what to allocate
  score: number;
  reasons: string[];
}

const PAYABLE = ['INV', 'DN'];

/** "inv 12", "INV-000012", "inv#12" -> "INV:12". Credit notes aren't payable. */
export function docKeys(text: string | null | undefined): string[] {
  if (!text) return [];
  const keys: string[] = [];
  for (const m of text.matchAll(/(?<![A-Z0-9])(INV|DN)[\s\-_#/.:]*0*(\d{1,9})(?![0-9])/gi)) {
    const key = `${m[1].toUpperCase()}:${parseInt(m[2], 10)}`;
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

const keyOf = (number: string) => docKeys(number)[0];

function remaining(line: PaymentLine) {
  return new Decimal(line.amount).minus(line.allocated);
}

/**
 * Allocations to make automatically: documents the payer named in the
 * reference or description, in the order named, each up to its balance.
 */
export function autoAllocations(line: PaymentLine, docs: OpenDoc[]): Proposal[] {
  let left = remaining(line);
  if (left.lte(0)) return [];
  const byKey = new Map(docs.filter((d) => d.currency === line.currency && PAYABLE.some((p) => d.number.startsWith(p)))
    .map((d) => [keyOf(d.number), d]));
  const named = [...docKeys(line.reference), ...docKeys(line.description)].filter((k, i, a) => a.indexOf(k) === i);

  const out: Proposal[] = [];
  for (const k of named) {
    const doc = byKey.get(k);
    if (!doc || left.lte(0)) continue;
    const amount = Decimal.min(left, doc.balance);
    if (amount.lte(0)) continue;
    out.push({ invoiceId: doc.id, number: doc.number, amount: amount.toFixed(2), score: 100, reasons: [`Reference names ${doc.number}`] });
    left = left.minus(amount);
  }
  return out;
}

// ---- suggestions ---------------------------------------------------------------

const STOP = new Set(['LTD', 'LIMITED', 'COMPANY', 'THE', 'AND', 'ENTERPRISES', 'ENTERPRISE', 'KENYA', 'GENERAL',
  'SUPPLIES', 'SERVICES', 'HARDWARE', 'SHOP', 'STORES', 'TRADERS', 'TRADING', 'GROUP', 'MRS', 'MISS']);

export function nameTokens(name: string | null | undefined): Set<string> {
  return new Set((name ?? '').toUpperCase().split(/[^A-Z]+/).filter((t) => t.length >= 3 && !STOP.has(t)));
}

/** Compares 2547XXXXXXXX numbers where either side may be masked with *. */
export function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let agreed = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '*' || b[i] === '*') continue;
    if (a[i] !== b[i]) return false;
    agreed++;
  }
  return agreed >= 6;
}

/**
 * Ranked suggestions for a line with money left to allocate. A suggestion
 * needs an exact amount match, or a partial amount plus the payer's phone,
 * or several weaker signals together — a name alone is never enough.
 */
export function suggest(line: PaymentLine, docs: OpenDoc[], limit = 3): Proposal[] {
  const left = remaining(line);
  if (left.lte(0)) return [];
  const payerTokens = nameTokens(line.counterpartyName);
  const named = new Set([...docKeys(line.reference), ...docKeys(line.description)]);

  const scored: (Proposal & { issueDate: Date })[] = [];
  for (const d of docs) {
    if (d.currency !== line.currency) continue;
    const balance = new Decimal(d.balance);
    if (balance.lte(0)) continue;

    const reasons: string[] = [];
    let score = 0;
    if (named.has(keyOf(d.number))) { score += 100; reasons.push(`Reference names ${d.number}`); }
    if (left.eq(balance)) { score += 50; reasons.push('Amount equals the balance due'); }
    else if (left.lt(balance)) { score += 5; reasons.push('Could be a part-payment'); }
    if (phonesMatch(line.counterpartyPhone, d.customer.phone)) { score += 30; reasons.push("Payer's phone matches the customer"); }
    const overlap = [...nameTokens(d.customer.name)].filter((t) => payerTokens.has(t));
    if (overlap.length) { score += 20; reasons.push(`Payer name matches the customer (${overlap.join(', ')})`); }

    if (score < 35) continue;
    scored.push({ invoiceId: d.id, number: d.number, amount: Decimal.min(left, balance).toFixed(2), score, reasons, issueDate: d.issueDate });
  }

  return scored
    .sort((a, b) => b.score - a.score || a.issueDate.getTime() - b.issueDate.getTime())
    .slice(0, limit)
    .map(({ issueDate: _, ...p }) => p);
}
