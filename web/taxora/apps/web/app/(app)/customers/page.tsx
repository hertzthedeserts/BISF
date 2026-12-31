'use client';
import { useEffect, useState } from 'react';
import { apiFetch, Customer } from '../../../lib/api';

const EMPTY = { name: '', kraPin: '', email: '', phone: '', address: '' };

export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = () => apiFetch('/customers').then(setCustomers).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    // Only send fields that were filled in — the API rejects empty email strings.
    const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim() !== ''));
    try {
      const c = await apiFetch('/customers', { method: 'POST', body: JSON.stringify(body) });
      setNotice(`Added ${c.name}.`);
      setForm(EMPTY);
      setShowForm(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save customer');
    } finally {
      setSaving(false);
    }
  }

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Customers</h1>
          <p className="muted" style={{ margin: 0 }}>The businesses and people you invoice.</p>
        </div>
        {!showForm && <button className="btn" onClick={() => { setShowForm(true); setNotice(null); }}>+ Add customer</button>}
      </div>

      {notice && <div className="alert success">{notice}</div>}
      {error && <div className="alert error">{error}</div>}

      {showForm && (
        <form className="card" onSubmit={submit}>
          <h2>New customer</h2>
          <div className="form-grid">
            <div className="field"><label>Name *</label><input value={form.name} onChange={set('name')} required placeholder="Wanjiku Hardware Ltd" /></div>
            <div className="field"><label>KRA PIN</label><input value={form.kraPin} onChange={set('kraPin')} placeholder="P051234567A" /></div>
            <div className="field"><label>Email</label><input type="email" value={form.email} onChange={set('email')} /></div>
            <div className="field"><label>Phone</label><input value={form.phone} onChange={set('phone')} placeholder="+254 7XX XXX XXX" /></div>
            <div className="field" style={{ gridColumn: '1 / -1' }}><label>Address</label><input value={form.address} onChange={set('address')} /></div>
          </div>
          <div className="actions">
            <button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save customer'}</button>
            <button className="btn secondary" type="button" onClick={() => { setShowForm(false); setForm(EMPTY); setError(null); }}>Cancel</button>
          </div>
        </form>
      )}

      <div className="card" style={{ padding: 0 }}>
        {!customers ? <div className="empty">Loading…</div> : customers.length === 0 ? (
          <div className="empty">No customers yet. Add one to start invoicing.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>KRA PIN</th><th>Email</th><th>Phone</th><th>Address</th></tr></thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td><strong>{c.name}</strong></td>
                    <td>{c.kraPin ?? <span className="muted">—</span>}</td>
                    <td>{c.email ?? <span className="muted">—</span>}</td>
                    <td>{c.phone ?? <span className="muted">—</span>}</td>
                    <td>{c.address ?? <span className="muted">—</span>}</td>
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
