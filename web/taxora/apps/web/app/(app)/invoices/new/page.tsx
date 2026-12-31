'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiFetch, Customer, Product } from '../../../../lib/api';
import LineEditor, { blankLine, DraftLine, toApiLines, validateLines } from '../../../components/LineEditor';

export default function NewInvoicePage() {
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([blankLine()]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([apiFetch('/customers'), apiFetch('/products')])
      .then(([c, p]) => { setCustomers(c); setProducts(p); })
      .catch((e) => setError(e.message));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!customerId) return setError('Choose a customer.');
    const lineError = validateLines(lines);
    if (lineError) return setError(lineError);
    setSaving(true);
    try {
      const body: Record<string, unknown> = { customerId, issueDate, lines: toApiLines(lines) };
      if (notes.trim()) body.notes = notes.trim();
      const inv = await apiFetch('/invoices', { method: 'POST', body: JSON.stringify(body) });
      window.location.href = `/invoices/${inv.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create invoice');
      setSaving(false);
    }
  }

  if (customers && customers.length === 0) {
    return (
      <>
        <h1>New invoice</h1>
        <div className="alert info" style={{ marginTop: 16 }}>
          You need at least one customer first. <Link href="/customers">Add a customer</Link>.
        </div>
      </>
    );
  }

  return (
    <form onSubmit={submit}>
      <div className="page-head">
        <div>
          <h1>New invoice</h1>
          <p className="muted" style={{ margin: 0 }}>Saved as a draft. You can review it before issuing.</p>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="card">
        <div className="form-grid">
          <div className="field">
            <label>Customer *</label>
            <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
              <option value="">Select a customer…</option>
              {customers?.map((c) => <option key={c.id} value={c.id}>{c.name}{c.kraPin ? ` (${c.kraPin})` : ''}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Issue date</label>
            <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
          </div>
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label>Notes</label>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional: payment terms, PO number…" />
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Items</h2>
        <LineEditor lines={lines} onChange={setLines} products={products} />
      </div>

      <div className="actions">
        <button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save draft'}</button>
        <Link className="btn secondary" href="/invoices">Cancel</Link>
      </div>
    </form>
  );
}
