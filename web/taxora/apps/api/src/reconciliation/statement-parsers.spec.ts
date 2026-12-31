import {
  normalizePhone, parseAmount, parseBankStatement, parseCsv, parseDate, parseMpesaStatement, StatementParseError,
} from './statement-parsers';

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, commas, CRLF and a BOM', () => {
    expect(parseCsv('﻿a,"b, c","say ""hi"""\r\n1,2,3\n')).toEqual([['a', 'b, c', 'say "hi"'], ['1', '2', '3']]);
  });
  it('drops blank lines and rejects an unclosed quote', () => {
    expect(parseCsv('a\n\n,\nb')).toEqual([['a'], ['b']]);
    expect(() => parseCsv('"oops')).toThrow(StatementParseError);
  });
});

describe('parseAmount', () => {
  it.each([
    ['1,234.50', '1234.5'], ['KES 2,000', '2000'], ['Ksh. 15.75', '15.75'], ['(500.00)', '-500'], ['-20', '-20'],
  ])('%s -> %s', (raw, out) => expect(parseAmount(raw)!.toString()).toBe(out));
  it('treats blanks as no amount and refuses junk', () => {
    expect(parseAmount('')).toBeNull();
    expect(parseAmount(' - ')).toBeNull();
    expect(() => parseAmount('12a')).toThrow(StatementParseError);
  });
});

describe('parseDate (East Africa Time)', () => {
  it('reads ISO, day-first and month-name dates', () => {
    expect(parseDate('2026-11-08 14:22:10').toISOString()).toBe('2026-11-08T11:22:10.000Z');
    expect(parseDate('08/11/2026 14:22').toISOString()).toBe('2026-11-08T11:22:00.000Z');
    expect(parseDate('8-Nov-2026').toISOString()).toBe('2026-11-07T21:00:00.000Z');
    expect(parseDate('08 November 2026 2:05 PM').toISOString()).toBe('2026-11-08T11:05:00.000Z');
  });
  it('rejects impossible dates', () => {
    expect(() => parseDate('31/02/2026')).toThrow(StatementParseError);
    expect(() => parseDate('yesterday')).toThrow(StatementParseError);
  });
});

describe('normalizePhone', () => {
  it.each([['0712 345 678', '254712345678'], ['+254712345678', '254712345678'], ['254712***678', '254712***678'], ['0110123456', '254110123456']])(
    '%s -> %s', (raw, out) => expect(normalizePhone(raw)).toBe(out));
  it('returns null for non-Kenyan or junk numbers', () => {
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });
});

const MPESA = [
  'Organization Name:,Demo Business Ltd',
  'Statement period:,01/11/2026 - 08/11/2026',
  '',
  'Receipt No.,Completion Time,Initiation Time,Details,Transaction Status,Paid In,Withdrawn,Balance,Balance Confirmed,Reason Type,Other Party Info,Linked Transaction ID,A/C No.',
  'SKB1XYZ001,2026-11-08 14:22:10,2026-11-08 14:22:09,Pay Bill from 254712***678 - JOHN KAMAU,Completed,"8,700.00",,"20,000.00",true,Pay Bill Online,254712***678 - JOHN KAMAU,,INV-000001',
  'SKB1XYZ002,2026-11-08 15:00:00,2026-11-08 15:00:00,Pay Bill from JANE WANJIKU,Completed,500.00,,"20,500.00",true,Pay Bill Online,JANE WANJIKU,,inv 2',
  'SKB1XYZ003,2026-11-08 16:00:00,2026-11-08 16:00:00,Business Charge,Completed,,30.00,"20,470.00",true,Charge,,,',
  'SKB1XYZ004,2026-11-08 17:00:00,2026-11-08 17:00:00,Pay Bill from X,Failed,100.00,,"20,470.00",true,Pay Bill Online,X,,',
  'SKB1XYZ002,2026-11-08 15:00:00,2026-11-08 15:00:00,Pay Bill from JANE WANJIKU,Completed,500.00,,"20,500.00",true,Pay Bill Online,JANE WANJIKU,,inv 2',
  'Total,,,,,"9,300.00",30.00,,,,,,',
].join('\n');

describe('parseMpesaStatement', () => {
  const r = parseMpesaStatement(MPESA);

  it('finds the header below the title block and keeps only completed money in', () => {
    expect(r.rowCount).toBe(5);
    expect(r.lines.map((l) => l.externalRef)).toEqual(['SKB1XYZ001', 'SKB1XYZ002']);
    expect(r.skipped.map((s) => s.reason)).toEqual(['money out', 'status "Failed"', 'repeated in this file']);
  });

  it('splits "Other Party Info" into a (masked) phone and a name, and keeps the account reference', () => {
    expect(r.lines[0]).toMatchObject({
      amount: '8700.00', reference: 'INV-000001', counterpartyName: 'JOHN KAMAU', counterpartyPhone: '254712***678',
    });
    expect(r.lines[0].transactionDate.toISOString()).toBe('2026-11-08T11:22:10.000Z');
    expect(r.lines[1]).toMatchObject({ counterpartyName: 'JANE WANJIKU', counterpartyPhone: null, reference: 'inv 2' });
  });

  it('explains what it expected when given the wrong file', () => {
    expect(() => parseMpesaStatement('Date,Amount\n1/1/2026,5')).toThrow(/Receipt No/);
  });

  it('names the row when a value is broken', () => {
    expect(() => parseMpesaStatement('Receipt No.,Completion Time,Paid In\nA1,not a date,5')).toThrow(/Row 2/);
  });
});

describe('parseBankStatement', () => {
  const csv = [
    'Account statement - Equity current',
    'Transaction Date,Value Date,Narration,Reference,Debit,Credit,Balance',
    '08/11/2026,08/11/2026,Opening balance,,,,"10,000.00"',
    '08/11/2026,08/11/2026,RTGS WANJIKU HARDWARE INV-000003,FT2631200001,,"12,500.00","22,500.00"',
    '08/11/2026,08/11/2026,Bank charges,,150.00,,"22,350.00"',
    '09/11/2026,09/11/2026,CASH DEPOSIT,,,1000,"23,350.00"',
    '09/11/2026,09/11/2026,CASH DEPOSIT,,,1000,"24,350.00"',
  ].join('\n');

  it('maps loosely named columns and keeps money in only', () => {
    const r = parseBankStatement(csv);
    expect(r.lines).toHaveLength(3);
    expect(r.lines[0]).toMatchObject({ amount: '12500.00', reference: 'FT2631200001', description: 'RTGS WANJIKU HARDWARE INV-000003' });
    expect(r.skipped).toEqual([{ row: 5, reason: 'money out' }]);
  });

  it('derives stable IDs when the bank gives none, telling identical lines apart', () => {
    const a = parseBankStatement(csv).lines;
    const b = parseBankStatement(csv).lines;
    expect(a[1].externalRef).toMatch(/^H[0-9a-f]{31}$/);
    expect(a[1].externalRef).not.toBe(a[2].externalRef);
    expect(b.map((l) => l.externalRef)).toEqual(a.map((l) => l.externalRef));
  });

  it('accepts a single signed Amount column', () => {
    const r = parseBankStatement('Date,Description,Amount\n2026-11-08,Payment in,250.00\n2026-11-08,Payment out,-90.00');
    expect(r.lines.map((l) => l.amount)).toEqual(['250.00']);
  });

  it('refuses a file without a money-in column', () => {
    expect(() => parseBankStatement('Date,Description,Debit\n2026-11-08,x,5')).toThrow(/Credit/);
  });
});
