'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  apiFetch, BillingOverview, Customer, date, DOC_LABEL, EtimsSubmission, Invoice, money, PAYMENT_LABEL, PaymentsSummary,
  PermitsSummary, SUBSCRIPTION_LABEL,
} from '../../../lib/api';

/** Loads one dashboard section; a section the person has no permission for just stays hidden. */
function useSection<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => { apiFetch(path).then(setData).catch(() => setData(null)); }, [path]);
  return data;
}

export default function DashboardPage() {
  const [docs, setDocs] = useState<Invoice[] | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const payments = useSection<PaymentsSummary>('/payments/summary');
  const permits = useSection<PermitsSummary>('/permits/summary');
  const billing = useSection<BillingOverview>('/billing');
  const failedEtims = useSection<EtimsSubmission[]>('/etims/submissions?status=FAILED&limit=100');

  useEffect(() => {
    Promise.all([apiFetch('/invoices?limit=100'), apiFetch('/customers')])
      .then(([d, c]) => { setDocs(d); setCustomers(c); })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="alert error">{error}</div>;
  if (!docs) return <p>Loading…</p>;

  const issued = docs.filter((d) => d.status === 'ISSUED');
  const drafts = docs.filter((d) => d.status === 'DRAFT');
  // Invoices and debit notes add to what was billed and to VAT; credit notes take it away.
  const sign = (d: Invoice) => (d.type === 'CREDIT_NOTE' ? -1 : 1);
  const billed = issued.reduce((s, d) => s + sign(d) * Number(d.total), 0);
  const netVat = issued.reduce((s, d) => s + sign(d) * Number(d.taxTotal), 0);
  const customerName = (id: string) => customers.find((c) => c.id === id)?.name ?? '—';
  const expiringPermits = permits ? permits.counts.EXPIRED + permits.counts.EXPIRING : 0;
  const isNew = issued.length === 0 && drafts.length === 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <p className="muted" style={{ margin: 0 }}>
            {docs.length === 100 ? 'Sales figures cover your latest 100 documents.' : 'Your business at a glance.'}
          </p>
        </div>
        <Link className="btn" href="/invoices/new">+ New invoice</Link>
      </div>

      {isNew && (
        <div className="alert info">
          Getting started: {customers.length === 0 ? <><Link href="/customers">add a customer</Link>, then </> : null}
          <Link href="/invoices/new">create your first invoice</Link>. Adding <Link href="/products">products</Link> makes repeat invoices quicker.
        </div>
      )}

      {/* Things that need someone's attention, most urgent first. */}
      {failedEtims && failedEtims.length > 0 && (
        <div className="alert error">
          {failedEtims.length} document{failedEtims.length === 1 ? ' was' : 's were'} not accepted by KRA eTIMS. <Link href="/etims">Review and retry →</Link>
        </div>
      )}
      {permits && expiringPermits > 0 && (
        <div className="alert info">
          {permits.counts.EXPIRED > 0 && <>{permits.counts.EXPIRED} permit{permits.counts.EXPIRED === 1 ? ' has' : 's have'} expired. </>}
          {permits.counts.EXPIRING > 0 && <>{permits.counts.EXPIRING} permit{permits.counts.EXPIRING === 1 ? '' : 's'} expire{permits.counts.EXPIRING === 1 ? 's' : ''} soon. </>}
          <Link href="/permits">See permits →</Link>
        </div>
      )}
      {payments && payments.lines.UNMATCHED + payments.lines.PARTIAL > 0 && (
        <div className="alert info">
          {money(payments.unallocatedAmount)} received hasn’t been matched to invoices yet. <Link href="/payments">Match payments →</Link>
        </div>
      )}

      <div className="stats">
        <div className="stat"><div className="label">Billed (net of credit notes)</div><div className="value">{money(billed)}</div>
          <div className="small muted">{issued.length} issued · {drafts.length} draft{drafts.length === 1 ? '' : 's'}</div></div>
        <div className="stat"><div className="label">Net VAT on issued documents</div><div className="value">{money(netVat)}</div></div>
        {payments && (
          <div className="stat"><div className="label">Customers owe</div><div className="value">{money(payments.outstandingAmount)}</div>
            <div className="small muted">{payments.openDocuments} unpaid document{payments.openDocuments === 1 ? '' : 's'}</div></div>
        )}
        {billing && (
          <div className="stat"><div className="label">Your plan</div><div className="value" style={{ fontSize: 18 }}>{billing.subscription.plan.name}</div>
            <div className="small muted">
              {SUBSCRIPTION_LABEL[billing.subscription.status]}
              {billing.subscription.status === 'TRIALING' && ` · ${billing.trialDaysLeft} day${billing.trialDaysLeft === 1 ? '' : 's'} left`}
            </div></div>
        )}
      </div>

      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '16px 20px 0' }} className="page-head">
          <h2 style={{ margin: 0 }}>Recent documents</h2>
          <Link className="small" href="/invoices">All invoices →</Link>
        </div>
        {docs.length === 0 ? (
          <div className="empty">No documents yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Number</th><th className="hide-sm">Type</th><th>Customer</th><th className="hide-sm">Date</th><th>Paid</th><th className="num">Total</th></tr></thead>
              <tbody>
                {docs.slice(0, 8).map((d) => (
                  <tr key={d.id} className="clickable" onClick={() => (window.location.href = `/invoices/${d.id}`)}>
                    <td>{d.number ?? <span className="muted">Draft</span>}</td>
                    <td className="hide-sm"><span className="badge type">{DOC_LABEL[d.type]}</span></td>
                    <td>{customerName(d.customerId)}</td>
                    <td className="hide-sm">{date(d.issueDate)}</td>
                    <td>{d.paymentStatus ? <span className={`badge ${d.paymentStatus}`}>{PAYMENT_LABEL[d.paymentStatus]}</span>
                      : <span className={`badge ${d.status}`}>{d.status === 'DRAFT' ? 'Draft' : 'Issued'}</span>}</td>
                    <td className="num">{money(d.total, d.currency)}</td>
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
