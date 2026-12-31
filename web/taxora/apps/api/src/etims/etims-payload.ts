import Decimal from 'decimal.js';
import { KraTaxType, SalesItem, SalesPayload } from './etims.types';

// Pure functions that turn an issued document into the OSCU sales payload.
// No I/O here, so every mapping rule is unit tested (etims-payload.spec.ts).

/**
 * Our tax categories -> KRA eTIMS tax type codes.
 * KRA bands: A = exempt, B = 16% standard, C = 0% zero-rated,
 * D = non-VAT, E = 8% (petroleum etc.). We don't issue D or E yet.
 * CONFIRM against the current KRA code list before go-live.
 */
export const TAX_TYPE_FOR_CATEGORY: Record<string, KraTaxType> = {
  EXEMPT: 'A',
  STANDARD: 'B',
  ZERO_RATED: 'C',
};

const DEFAULT_BAND_RATES: Record<KraTaxType, number> = { A: 0, B: 16, C: 0, D: 0, E: 8 };
const BANDS: KraTaxType[] = ['A', 'B', 'C', 'D', 'E'];

export class EtimsPayloadError extends Error {}

export interface PayloadLine {
  description: string;
  quantity: Decimal.Value;
  unitPrice: Decimal.Value;
  discount: Decimal.Value;
  taxCategory: string;
  taxRate: Decimal.Value;
  netAmount: Decimal.Value;
  taxAmount: Decimal.Value;
  grossAmount: Decimal.Value;
}

export interface PayloadDocument {
  type: 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  number: string | null;
  issueDate: Date;
  issuedAt: Date | null;
  notes: string | null;
  customer: { name: string; kraPin: string | null };
  lines: PayloadLine[];
}

export interface PayloadContext {
  kraPin: string;
  branchId: string;
  traderInvoiceNo: number;
  /** Required for credit notes: the trader invoice number KRA knows the original by. */
  originalTraderInvoiceNo?: number;
  originalNumber?: string | null;
}

const money = (v: Decimal.Value) => new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();

/** KRA timestamps are East Africa Time (UTC+3, no DST), formatted without separators. */
export function formatEat(d: Date, withTime: boolean): string {
  const eat = new Date(d.getTime() + 3 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  const ymd = `${eat.getUTCFullYear()}${p(eat.getUTCMonth() + 1)}${p(eat.getUTCDate())}`;
  return withTime ? `${ymd}${p(eat.getUTCHours())}${p(eat.getUTCMinutes())}${p(eat.getUTCSeconds())}` : ymd;
}

export function buildSalesPayload(doc: PayloadDocument, ctx: PayloadContext): SalesPayload {
  if (!doc.issuedAt || !doc.number) throw new EtimsPayloadError('Only issued documents can be submitted to eTIMS');
  if (!doc.lines.length) throw new EtimsPayloadError('Document has no lines');
  const isCredit = doc.type === 'CREDIT_NOTE';
  if (isCredit && !ctx.originalTraderInvoiceNo) {
    throw new EtimsPayloadError('A credit note needs the original invoice’s eTIMS number');
  }

  const taxable: Record<KraTaxType, Decimal> = { A: new Decimal(0), B: new Decimal(0), C: new Decimal(0), D: new Decimal(0), E: new Decimal(0) };
  const tax: Record<KraTaxType, Decimal> = { A: new Decimal(0), B: new Decimal(0), C: new Decimal(0), D: new Decimal(0), E: new Decimal(0) };
  const rates: Record<KraTaxType, number> = { ...DEFAULT_BAND_RATES };

  const itemList: SalesItem[] = doc.lines.map((l, i) => {
    const band = TAX_TYPE_FOR_CATEGORY[l.taxCategory];
    if (!band) throw new EtimsPayloadError(`No eTIMS tax type for category ${l.taxCategory}`);
    taxable[band] = taxable[band].plus(l.netAmount);
    tax[band] = tax[band].plus(l.taxAmount);
    rates[band] = new Decimal(l.taxRate).toNumber();

    const qty = new Decimal(l.quantity);
    return {
      itemSeq: i + 1,
      itemCd: null,    // KRA item code — needs item registration (not built yet, see docs/ETIMS.md)
      itemClsCd: null, // KRA item classification code — same
      itemNm: l.description.slice(0, 200),
      bcd: null,
      pkgUnitCd: 'NT',
      pkg: 1,
      qtyUnitCd: 'U',
      qty: qty.toNumber(),
      prc: money(l.unitPrice),
      splyAmt: money(qty.times(l.unitPrice)),
      dcRt: 0,
      dcAmt: money(l.discount),
      isrccCd: null, isrccNm: null, isrcRt: null, isrcAmt: null,
      taxTyCd: band,
      taxblAmt: money(l.netAmount),
      taxAmt: money(l.taxAmount),
      totAmt: money(l.grossAmount),
    };
  });

  const totTaxbl = BANDS.reduce((s, b) => s.plus(taxable[b]), new Decimal(0));
  const totTax = BANDS.reduce((s, b) => s.plus(tax[b]), new Decimal(0));
  const custTin = doc.customer.kraPin?.trim() || null;

  const remarkParts = [doc.number];
  if (doc.type === 'DEBIT_NOTE' && ctx.originalNumber) remarkParts.push(`Debit note against ${ctx.originalNumber}`);
  if (doc.notes) remarkParts.push(doc.notes);

  return {
    tin: ctx.kraPin,
    bhfId: ctx.branchId,
    invcNo: ctx.traderInvoiceNo,
    orgInvcNo: isCredit ? ctx.originalTraderInvoiceNo! : 0,
    custTin,
    custNm: doc.customer.name.slice(0, 60),
    salesTyCd: 'N',
    rcptTyCd: isCredit ? 'R' : 'S',
    pmtTyCd: '01',
    salesSttsCd: '02',
    cfmDt: formatEat(doc.issuedAt, true),
    salesDt: formatEat(doc.issueDate, false),
    stockRlsDt: null,
    cnclReqDt: null,
    cnclDt: null,
    rfdDt: isCredit ? formatEat(doc.issuedAt, true) : null,
    rfdRsnCd: null, // refund reason code — confirm the required code list in the KRA sandbox
    totItemCnt: itemList.length,
    taxblAmtA: money(taxable.A), taxblAmtB: money(taxable.B), taxblAmtC: money(taxable.C), taxblAmtD: money(taxable.D), taxblAmtE: money(taxable.E),
    taxRtA: rates.A, taxRtB: rates.B, taxRtC: rates.C, taxRtD: rates.D, taxRtE: rates.E,
    taxAmtA: money(tax.A), taxAmtB: money(tax.B), taxAmtC: money(tax.C), taxAmtD: money(tax.D), taxAmtE: money(tax.E),
    totTaxblAmt: money(totTaxbl),
    totTaxAmt: money(totTax),
    totAmt: money(totTaxbl.plus(totTax)),
    prchrAcptcYn: 'N',
    remark: remarkParts.join(' | ').slice(0, 400),
    regrId: 'kenyan-avalara', regrNm: 'kenyan-avalara',
    modrId: 'kenyan-avalara', modrNm: 'kenyan-avalara',
    receipt: {
      custTin, custMblNo: null, rptNo: 0, trdeNm: null, adrs: null, topMsg: null, btmMsg: null, prchrAcptcYn: 'N',
    },
    itemList,
  };
}

/** The text encoded in the receipt QR code. */
export function buildQrData(p: {
  mode: 'SIMULATOR' | 'OSCU'; kraPin: string; branchId: string; receiptSignature: string; cuInvoiceNo: string;
  qrBaseUrl: string;
}): string {
  if (p.mode === 'SIMULATOR') return `SIMULATED-ETIMS|NOT-A-VALID-TAX-RECEIPT|${p.cuInvoiceNo}`;
  return `${p.qrBaseUrl}?Data=${p.kraPin}${p.branchId}${p.receiptSignature}`;
}
