'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiFetch, Customer, date, DOC_LABEL, DocType, ETIMS_LABEL, Invoice, money, PAYMENT_LABEL } from '../../../lib/api';

const PAGE = 25;

export default function InvoicesPage() {
  const [docs, setDocs] = useState<Invoice[] | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [type, setType] = useState<'' | DocType>('');
  const [status, setStatus] = useState<'' | 'DRAFT' | 'ISSUED'>('');
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { apiFetch('/customers').then(setCustomers).catch(() => {}); }, []);

  useEffect(() => {
    setDocs(null);
    const q = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (type) q.set('type', type);
    if (status) q.set('status', status);
    apiFetch(`/invoices?${q}`).then(setDocs).catch((e) => setError(e.message));
  }, [type, status, offset]);

  const customerName = (id: string) => customers.find((c) => c.id === id)?.name ?? '—';

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Invoices & notes</h1>
          <p className="muted" style={{ margin: 0 }}>Invoices, credit notes and debit notes.</p>
        </div>
        <Link className="btn" href="/invoices/new">+ New invoice</Link>
      </div>

      <div className="actions" style={{ marginTop: 0, marginBottom: 16 }}>
        <select style={{ width: 'auto' }} value={type} onChange={(e) => { setOffset(0); setType(e.target.value as DocType | ''); }}>
          <option value="">All types</option>
          <option value="INVOICE">Invoices</option>
          <option value="CREDIT_NOTE">Credit notes</option>
          <option value="DEBIT_NOTE">Debit notes</option>
        </select>
        <select style={{ width: 'auto' }} value={status} onChange={(e) => { setOffset(0); setStatus(e.target.value as '' | 'DRAFT' | 'ISSUED'); }}>
          <option value="">Any status</option>
          <option value="DRAFT">Draft</option>
          <option value="ISSUED">Issued</option>
        </select>
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="card" style={{ padding: 0 }}>
        {!docs ? <div className="empty">Loading…</div> : docs.length === 0 ? (
          <div className="empty">{offset > 0 ? 'No more documents.' : 'No documents match.'}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Number</th><th className="hide-sm">Type</th><th>Customer</th><th className="hide-sm">Date</th><th className="hide-sm">Status</th><th className="hide-sm">eTIMS</th><th>Paid</th><th className="num">Total</th><th className="num hide-sm">Balance</th></tr></thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className="clickable" onClick={() => (window.location.href = `/invoices/${d.id}`)}>
                    <td><Link href={`/invoices/${d.id}`}>{d.number ?? 'Draft'}</Link></td>
                    <td className="hide-sm"><span className="badge type">{DOC_LABEL[d.type]}</span></td>
                    <td>{customerName(d.customerId)}</td>
                    <td className="hide-sm">{date(d.issueDate)}</td>
                    <td className="hide-sm"><span className={`badge ${d.status}`}>{d.status}</span></td>
                    <td className="hide-sm">{d.status === 'ISSUED' ? <span className={`badge ${d.etimsStatus}`}>{ETIMS_LABEL[d.etimsStatus]}</span> : <span className="muted">—</span>}</td>
                    <td>{d.paymentStatus ? <span className={`badge ${d.paymentStatus}`}>{PAYMENT_LABEL[d.paymentStatus]}</span>
                      : <span className={`badge ${d.status}`}>{d.status === 'DRAFT' ? 'Draft' : DOC_LABEL[d.type]}</span>}</td>
                    <td className="num">{money(d.total, d.currency)}</td>
                    <td className="num hide-sm">{d.balance != null ? money(d.balance, d.currency) : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="actions" style={{ justifyContent: 'flex-end' }}>
        <button className="btn secondary small" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>← Previous</button>
        <button className="btn secondary small" disabled={!docs || docs.length < PAGE} onClick={() => setOffset(offset + PAGE)}>Next →</button>
      </div>
    </>
  );
}
