import { createHash } from 'crypto';
import Decimal from 'decimal.js';

// Statement file -> normalized money-in lines. Pure functions, no I/O,
// fully unit tested (statement-parsers.spec.ts).

export class StatementParseError extends Error {}

export interface ParsedLine {
  externalRef: string;
  transactionDate: Date;
  amount: string; // 2dp, > 0
  reference: string | null;
  description: string | null;
  counterpartyName: string | null;
  counterpartyPhone: string | null;
}

export interface ParseResult {
  rowCount: number;
  lines: ParsedLine[];
  skipped: { row: number; reason: string }[];
}

// ---- CSV (RFC 4180: quoted fields, "" escapes, CRLF or LF) ------------------

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^﻿/, ''); // Excel's UTF-8 BOM

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (quoted) throw new StatementParseError('The file has an unclosed quote');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

// ---- shared helpers ------------------------------------------------------------

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Finds the header row (statements often have a title block above it) and maps columns. */
function locateHeader(rows: string[][], aliases: Record<string, string[]>, required: string[]) {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const cells = rows[i].map(norm);
    const map: Record<string, number> = {};
    for (const [key, names] of Object.entries(aliases)) {
      const idx = cells.findIndex((c) => names.includes(c));
      if (idx >= 0) map[key] = idx;
    }
    if (required.every((k) => k in map)) return { headerRow: i, map };
  }
  return null;
}

/** "1,234.50", "KES 1,234.50", "(500.00)" -> Decimal; blank -> null. */
export function parseAmount(raw: string | undefined): Decimal | null {
  if (raw === undefined) return null;
  let t = raw.trim().replace(/^(KES|KSH|KSHS)\.?\s*/i, '').replace(/,/g, '').replace(/\s/g, '');
  if (t === '' || t === '-') return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  if (!/^-?\d+(\.\d+)?$/.test(t)) throw new StatementParseError(`"${raw}" is not an amount`);
  const d = new Decimal(t);
  return neg ? d.neg() : d;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/**
 * Dates as Kenyan statements write them, read as East Africa Time (UTC+3):
 * 2026-11-08 14:22:10 · 08/11/2026 14:22 (day first) · 08-Nov-2026 · 8 Nov 2026.
 */
export function parseDate(raw: string): Date {
  const t = raw.trim();
  let y: number, mo: number, d: number;
  let rest = '';
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T\s]?(.*)$/))) { [y, mo, d] = [+m[1], +m[2], +m[3]]; rest = m[4]; }
  else if ((m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*(.*)$/))) { [d, mo, y] = [+m[1], +m[2], +m[3]]; rest = m[4]; }
  else if ((m = t.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-,]*(\d{4})\s*(.*)$/)) && MONTHS[m[2].toLowerCase()]) {
    [d, mo, y] = [+m[1], MONTHS[m[2].toLowerCase()], +m[3]]; rest = m[4];
  } else throw new StatementParseError(`"${raw}" is not a date this importer understands`);

  let hh = 0, mm = 0, ss = 0;
  const tm = rest.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (tm) {
    hh = +tm[1]; mm = +tm[2]; ss = tm[3] ? +tm[3] : 0;
    if (tm[4]) { const pm = tm[4].toUpperCase() === 'PM'; if (hh === 12) hh = pm ? 12 : 0; else if (pm) hh += 12; }
  }
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || hh > 23 || mm > 59 || ss > 59) {
    throw new StatementParseError(`"${raw}" is not a valid date`); // e.g. 31/02/2026
  }
  return new Date(Date.UTC(y, mo - 1, d, hh - 3, mm, ss)); // EAT -> UTC
}

/** Kenyan mobile numbers to 2547XXXXXXXX form; keeps Safaricom's * masking. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.replace(/[\s()-]/g, '');
  const m = t.match(/^\+?(254|0)([17][0-9*]{8})$/);
  return m ? `254${m[2]}` : null;
}

const clean = (v: string | undefined) => {
  const t = v?.trim();
  return t ? t.slice(0, 500) : null;
};

// ---- M-Pesa business portal statement ---------------------------------------

const MPESA_ALIASES = {
  receipt: ['receiptno', 'receiptnumber', 'receipt', 'transactionid'],
  completed: ['completiontime', 'completiondate', 'transactiondate', 'date'],
  details: ['details', 'description'],
  status: ['transactionstatus', 'status'],
  paidIn: ['paidin', 'credit', 'moneyin'],
  withdrawn: ['withdrawn', 'withdrawal', 'debit', 'moneyout'],
  otherParty: ['otherpartyinfo', 'otherparty', 'sender'],
  account: ['acno', 'accountno', 'accountnumber', 'billrefnumber', 'billreference', 'reference'],
};

export function parseMpesaStatement(text: string): ParseResult {
  const rows = parseCsv(text);
  const header = locateHeader(rows, MPESA_ALIASES, ['receipt', 'completed', 'paidIn']);
  if (!header) {
    throw new StatementParseError('This does not look like an M-Pesa statement: expected columns "Receipt No.", "Completion Time" and "Paid In"');
  }
  const { headerRow, map } = header;
  const out: ParseResult = { rowCount: 0, lines: [], skipped: [] };
  const seen = new Set<string>();

  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = i + 1;
    const receipt = r[map.receipt]?.trim();
    // Footer / totals rows have no receipt number or no completion time.
    if (!receipt || /^(total|totals|summary)\b/i.test(receipt) || !r[map.completed]?.trim()) continue;
    out.rowCount++;

    const status = map.status !== undefined ? r[map.status]?.trim().toLowerCase() : 'completed';
    if (status && status !== 'completed') { out.skipped.push({ row: rowNo, reason: `status "${r[map.status]}"` }); continue; }

    let paidIn: Decimal | null;
    try { paidIn = parseAmount(r[map.paidIn]); }
    catch (e) { throw new StatementParseError(`Row ${rowNo}: ${(e as Error).message}`); }
    if (!paidIn || paidIn.lte(0)) { out.skipped.push({ row: rowNo, reason: 'money out' }); continue; }
    if (seen.has(receipt)) { out.skipped.push({ row: rowNo, reason: 'repeated in this file' }); continue; }
    seen.add(receipt);

    let when: Date;
    try { when = parseDate(r[map.completed] ?? ''); }
    catch (e) { throw new StatementParseError(`Row ${rowNo}: ${(e as Error).message}`); }

    // "Other Party Info" looks like "254712***678 - JOHN DOE" or "JOHN DOE".
    const party = clean(map.otherParty !== undefined ? r[map.otherParty] : undefined)
      ?? clean(map.details !== undefined ? r[map.details]?.replace(/^.*?from\s+/i, '') : undefined);
    let phone: string | null = null;
    let name: string | null = party;
    const pm = party?.match(/^\s*(\+?[0-9*]{9,13})\s*-\s*(.*)$/);
    if (pm) { phone = normalizePhone(pm[1]); name = clean(pm[2]); }

    out.lines.push({
      externalRef: receipt.toUpperCase(),
      transactionDate: when,
      amount: paidIn.toFixed(2),
      reference: clean(map.account !== undefined ? r[map.account] : undefined),
      description: clean(map.details !== undefined ? r[map.details] : undefined),
      counterpartyName: name,
      counterpartyPhone: phone,
    });
  }
  return out;
}

// ---- Generic bank CSV --------------------------------------------------------

const BANK_ALIASES = {
  date: ['date', 'transactiondate', 'trandate', 'postingdate', 'valuedate', 'bookingdate'],
  credit: ['credit', 'credits', 'moneyin', 'paidin', 'deposit', 'deposits', 'creditamount', 'cr'],
  debit: ['debit', 'debits', 'moneyout', 'withdrawal', 'withdrawals', 'debitamount', 'dr'],
  amount: ['amount', 'transactionamount'],
  reference: ['reference', 'ref', 'refno', 'referenceno', 'referencenumber', 'transactionreference', 'chequeno', 'customerreference'],
  description: ['description', 'narration', 'narrative', 'details', 'particulars', 'transactiondetails', 'remarks'],
  bankRef: ['transactionid', 'bankreference', 'tranid', 'documentno', 'journalno'],
};

/**
 * Any bank export with a date column, and either a credit column or a
 * signed amount column. Header names are matched loosely (see aliases).
 */
export function parseBankStatement(text: string): ParseResult {
  const rows = parseCsv(text);
  const header = locateHeader(rows, BANK_ALIASES, ['date']);
  if (!header || (header.map.credit === undefined && header.map.amount === undefined)) {
    throw new StatementParseError('Could not find the columns: the file needs a "Date" column and a "Credit" (money in) or signed "Amount" column');
  }
  const { headerRow, map } = header;
  const out: ParseResult = { rowCount: 0, lines: [], skipped: [] };
  const occurrences = new Map<string, number>();

  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = i + 1;
    const rawDate = r[map.date]?.trim();
    if (!rawDate) continue;
    if (/^(opening|closing|total|balance)/i.test(rawDate)) continue;

    let amount: Decimal | null;
    let debit: Decimal | null = null;
    let when: Date;
    try {
      amount = map.credit !== undefined ? parseAmount(r[map.credit]) : parseAmount(r[map.amount]);
      if (map.debit !== undefined) debit = parseAmount(r[map.debit]);
      when = parseDate(rawDate);
    } catch (e) { throw new StatementParseError(`Row ${rowNo}: ${(e as Error).message}`); }
    if (!amount && !debit) continue; // opening/closing balance and other non-transaction rows
    out.rowCount++;
    if (!amount || amount.lte(0)) { out.skipped.push({ row: rowNo, reason: 'money out' }); continue; }

    const reference = clean(map.reference !== undefined ? r[map.reference] : undefined);
    const description = clean(map.description !== undefined ? r[map.description] : undefined);
    let externalRef = clean(map.bankRef !== undefined ? r[map.bankRef] : undefined);
    if (!externalRef) {
      // No bank transaction ID: derive a stable one, so re-importing an
      // overlapping statement recognises the same line. Identical lines on
      // the same day are told apart by their order within the file.
      const key = [when.toISOString(), amount.toFixed(2), reference ?? '', description ?? ''].join('|');
      const n = (occurrences.get(key) ?? 0) + 1;
      occurrences.set(key, n);
      externalRef = 'H' + createHash('sha256').update(`${key}|${n}`).digest('hex').slice(0, 31);
    }

    out.lines.push({
      externalRef, transactionDate: when, amount: amount.toFixed(2), reference, description,
      counterpartyName: null, counterpartyPhone: null,
    });
  }
  return out;
}
