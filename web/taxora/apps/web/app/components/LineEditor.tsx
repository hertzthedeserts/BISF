'use client';
import { money, Product, TAX_LABEL, TaxCategory } from '../../lib/api';

export interface DraftLine {
  productId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  taxCategory: TaxCategory;
}

export const blankLine = (): DraftLine => ({
  productId: '', description: '', quantity: '1', unitPrice: '', discount: '', taxCategory: 'STANDARD',
});

// Preview only — the API is the source of truth for VAT and returns the real figures on save.
const PREVIEW_RATE: Record<TaxCategory, number> = { STANDARD: 0.16, ZERO_RATED: 0, EXEMPT: 0 };

export function previewLine(l: DraftLine) {
  const net = Math.max(0, (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) - (Number(l.discount) || 0));
  const vat = Math.round(net * PREVIEW_RATE[l.taxCategory] * 100) / 100;
  return { net, vat, gross: net + vat };
}

/** Converts editor rows into the API's InvoiceLineDto shape, dropping blank optional fields. */
export function toApiLines(lines: DraftLine[]) {
  return lines.map((l) => {
    const out: Record<string, string> = { quantity: l.quantity.trim() };
    if (l.productId) out.productId = l.productId;
    if (l.description.trim()) out.description = l.description.trim();
    if (l.unitPrice.trim()) out.unitPrice = l.unitPrice.trim();
    if (l.discount.trim()) out.discount = l.discount.trim();
    out.taxCategory = l.taxCategory;
    return out;
  });
}

export function validateLines(lines: DraftLine[]): string | null {
  for (const [i, l] of lines.entries()) {
    const n = i + 1;
    if (!/^\d+(\.\d{1,4})?$/.test(l.quantity.trim()) || Number(l.quantity) <= 0) return `Line ${n}: quantity must be a positive number.`;
    if (!l.productId && !l.description.trim()) return `Line ${n}: pick a product or type a description.`;
    if (!l.productId && !l.unitPrice.trim()) return `Line ${n}: enter a unit price.`;
    if (l.unitPrice.trim() && !/^\d+(\.\d{1,2})?$/.test(l.unitPrice.trim())) return `Line ${n}: unit price must be like 750.00.`;
    if (l.discount.trim() && !/^\d+(\.\d{1,2})?$/.test(l.discount.trim())) return `Line ${n}: discount must be like 50.00.`;
  }
  return null;
}

export default function LineEditor({ lines, onChange, products, currency = 'KES' }: {
  lines: DraftLine[];
  onChange: (lines: DraftLine[]) => void;
  products: Product[];
  currency?: string;
}) {
  const update = (i: number, patch: Partial<DraftLine>) =>
    onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  function pickProduct(i: number, productId: string) {
    const p = products.find((x) => x.id === productId);
    update(i, p
      ? { productId, description: p.name, unitPrice: Number(p.unitPrice).toFixed(2), taxCategory: p.taxCategory }
      : { productId: '' });
  }

  const totals = lines.reduce((t, l) => {
    const p = previewLine(l);
    return { net: t.net + p.net, vat: t.vat + p.vat, gross: t.gross + p.gross };
  }, { net: 0, vat: 0, gross: 0 });

  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th style={{ minWidth: 160 }}>Product</th>
              <th style={{ minWidth: 180 }}>Description</th>
              {/* min-widths, not widths: tables shrink "width" columns, which made these unreadable at ~1000px */}
              <th style={{ minWidth: 80 }}>Qty</th>
              <th style={{ minWidth: 115 }}>Unit price</th>
              <th style={{ minWidth: 100 }}>Discount</th>
              <th style={{ minWidth: 150 }}>VAT</th>
              <th className="num">Line total</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>
                  <select value={l.productId} onChange={(e) => pickProduct(i, e.target.value)}>
                    <option value="">— Custom item —</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </td>
                <td><input value={l.description} onChange={(e) => update(i, { description: e.target.value })} placeholder="Description" /></td>
                <td><input value={l.quantity} inputMode="decimal" onChange={(e) => update(i, { quantity: e.target.value })} /></td>
                <td><input value={l.unitPrice} inputMode="decimal" placeholder="0.00" onChange={(e) => update(i, { unitPrice: e.target.value })} /></td>
                <td><input value={l.discount} inputMode="decimal" placeholder="0.00" onChange={(e) => update(i, { discount: e.target.value })} /></td>
                <td>
                  <select value={l.taxCategory} onChange={(e) => update(i, { taxCategory: e.target.value as TaxCategory })}>
                    {Object.entries(TAX_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </td>
                <td className="num">{money(previewLine(l).gross, currency)}</td>
                <td>
                  {lines.length > 1 && (
                    <button type="button" className="link-btn" title="Remove line" aria-label="Remove line"
                      onClick={() => onChange(lines.filter((_, j) => j !== i))}>✕</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="actions" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <button type="button" className="btn secondary small" onClick={() => onChange([...lines, blankLine()])}>+ Add line</button>
        <div className="totals">
          <div><span>Subtotal (excl. VAT)</span><span>{money(totals.net, currency)}</span></div>
          <div><span>VAT</span><span>{money(totals.vat, currency)}</span></div>
          <div className="grand"><span>Estimated total</span><span>{money(totals.gross, currency)}</span></div>
          <div className="explain" style={{ display: 'block' }}>Estimate. Final VAT is calculated by the server when you save.</div>
        </div>
      </div>
    </>
  );
}
