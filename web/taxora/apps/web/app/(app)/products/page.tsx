'use client';
import { useEffect, useState } from 'react';
import { apiFetch, money, Product, TAX_LABEL, TaxCategory } from '../../../lib/api';

const EMPTY = { sku: '', name: '', description: '', unitPrice: '', taxCategory: 'STANDARD' as TaxCategory };

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = () => apiFetch('/products').then(setProducts).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    const body = Object.fromEntries(Object.entries(form).filter(([, v]) => String(v).trim() !== ''));
    try {
      const p = await apiFetch('/products', { method: 'POST', body: JSON.stringify(body) });
      setNotice(`Added ${p.name}.`);
      setForm(EMPTY);
      setShowForm(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save product');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Products & services</h1>
          <p className="muted" style={{ margin: 0 }}>Prices are VAT-exclusive; VAT is added on the invoice.</p>
        </div>
        {!showForm && <button className="btn" onClick={() => { setShowForm(true); setNotice(null); }}>+ Add product</button>}
      </div>

      {notice && <div className="alert success">{notice}</div>}
      {error && <div className="alert error">{error}</div>}

      {showForm && (
        <form className="card" onSubmit={submit}>
          <h2>New product or service</h2>
          <div className="form-grid">
            <div className="field"><label>Name *</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="Cement 50kg" /></div>
            <div className="field"><label>SKU</label>
              <input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="CEM-50" /></div>
            <div className="field"><label>Unit price (KES, excl. VAT) *</label>
              <input value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: e.target.value })} required
                inputMode="decimal" pattern="\d+(\.\d{1,2})?" title="A number with up to 2 decimals, e.g. 750.00" placeholder="750.00" /></div>
            <div className="field"><label>VAT category *</label>
              <select value={form.taxCategory} onChange={(e) => setForm({ ...form, taxCategory: e.target.value as TaxCategory })}>
                {Object.entries(TAX_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></div>
            <div className="field" style={{ gridColumn: '1 / -1' }}><label>Description</label>
              <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
          </div>
          <div className="actions">
            <button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save product'}</button>
            <button className="btn secondary" type="button" onClick={() => { setShowForm(false); setForm(EMPTY); setError(null); }}>Cancel</button>
          </div>
        </form>
      )}

      <div className="card" style={{ padding: 0 }}>
        {!products ? <div className="empty">Loading…</div> : products.length === 0 ? (
          <div className="empty">No products yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>SKU</th><th>VAT category</th><th className="num">Unit price</th></tr></thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.name}</strong>{p.description && <div className="explain">{p.description}</div>}</td>
                    <td>{p.sku ?? <span className="muted">—</span>}</td>
                    <td>{TAX_LABEL[p.taxCategory]}</td>
                    <td className="num">{money(p.unitPrice)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
