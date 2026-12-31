'use client';
import { useEffect, useState } from 'react';
import { apiFetch, BillingInvoice, BillingOverview, date, money, Plan, SUBSCRIPTION_LABEL } from '../../../lib/api';

const limit = (n: number | null) => (n === null ? 'Unlimited' : n.toLocaleString('en-KE'));
/** "1 location", "3 locations", "Unlimited locations". */
const count = (n: number | null, one: string, many: string) => `${limit(n)} ${n === 1 ? one : many}`;

function Meter({ label, used, max }: { label: string; used: number; max: number | null }) {
  const pct = max ? Math.min(100, Math.round((used / max) * 100)) : 0;
  // At the limit isn't an error, so amber (not red), with the note below.
  const color = max && pct >= 80 ? 'var(--warn)' : 'var(--primary)';
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{used.toLocaleString('en-KE')}<span className="small muted"> / {limit(max)}</span></div>
      {max !== null && (
        <div style={{ height: 6, background: 'var(--bg)', borderRadius: 3, marginTop: 6, overflow: 'hidden' }} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
          <div style={{ width: `${pct}%`, height: '100%', background: color }} />
        </div>
      )}
      {max !== null && used >= max && <div className="small" style={{ color: 'var(--warn)', marginTop: 4 }}>Limit reached — upgrade to add more</div>}
    </div>
  );
}

export default function BillingPage() {
  const [b, setB] = useState<BillingOverview | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [invoices, setInvoices] = useState<BillingInvoice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  async function load() {
    const [o, p, i] = await Promise.all([apiFetch('/billing'), apiFetch('/billing/plans'), apiFetch('/billing/invoices')]);
    setB(o); setPlans(p); setInvoices(i);
  }
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  async function run(fn: () => Promise<string | void>) {
    setBusy(true); setError(null); setNotice(null);
    try { const m = await fn(); if (m) setNotice(m); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); }
    finally { setBusy(false); }
  }

  if (!b) return error ? <div className="alert error">{error}</div> : <p>Loading…</p>;
  const s = b.subscription;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Billing</h1>
          <p className="muted" style={{ margin: 0 }}>Your Taxora plan, usage and invoices from us.</p>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <div className="card">
        <div className="page-head" style={{ marginBottom: 6 }}>
          <div>
            <h2 style={{ margin: 0 }}>{s.plan.name} plan</h2>
            <div className="actions" style={{ marginTop: 6 }}>
              <span className={`badge ${s.status === 'PAST_DUE' ? 'FAILED' : s.status === 'CANCELLED' ? 'NOT_SUBMITTED' : s.status === 'TRIALING' ? 'PENDING' : 'SUBMITTED'}`}>{SUBSCRIPTION_LABEL[s.status]}</span>
              <span className="small muted">
                {s.status === 'TRIALING' && `Trial ends ${date(s.trialEndsAt)} (${b.trialDaysLeft} day${b.trialDaysLeft === 1 ? '' : 's'} left)`}
                {(s.status === 'ACTIVE' || s.status === 'PAST_DUE') && s.currentPeriodEnd && `Current period ends ${date(s.currentPeriodEnd)}`}
              </span>
            </div>
          </div>
          <div className="value" style={{ fontSize: 22, fontWeight: 700 }}>{money(s.plan.priceMonthly)}<span className="small muted"> / month + VAT</span></div>
        </div>
        {s.pendingPlan && <p className="small" style={{ marginBottom: 0 }}>Switching to <strong>{s.pendingPlan.name}</strong> when this period ends.</p>}
        {s.cancelAtPeriodEnd && (
          <div className="alert info" style={{ marginTop: 10, marginBottom: 0 }}>
            Ends {s.status === 'TRIALING' ? `when the trial ends (${date(s.trialEndsAt)})` : `on ${s.currentPeriodEnd ? date(s.currentPeriodEnd) : 'period end'}`}.{' '}
            <button className="btn small" disabled={busy} onClick={() => run(async () => { await apiFetch('/billing/subscription/resume', { method: 'POST' }); return 'Your subscription will continue.'; })}>Keep my subscription</button>
          </div>
        )}
        {b.restricted && (
          <div className="alert error" style={{ marginTop: 10, marginBottom: 0 }}>
            New invoices, payment accounts and locations are paused. Everything you already have stays available.
          </div>
        )}
      </div>

      <h2>This month</h2>
      <div className="stats">
        <Meter label="Documents issued" used={b.usage.documentsThisMonth} max={s.plan.maxDocumentsPerMonth} />
        <Meter label="Payment accounts" used={b.usage.paymentAccounts} max={s.plan.maxPaymentAccounts} />
        <Meter label="Locations" used={b.usage.locations} max={s.plan.maxLocations} />
        <Meter label="Users" used={b.usage.users} max={s.plan.maxUsers} />
      </div>

      {b.openInvoices.length > 0 && (
        <div className="card">
          <h2>Amount due: {money(b.amountDue)}</h2>
          {b.openInvoices.map((i) => (
            <div key={i.id} className="actions" style={{ marginTop: 6 }}>
              <span><strong>{i.number}</strong> · {money(i.total)} · due {date(i.dueAt)}{new Date(i.dueAt) < new Date() && <span style={{ color: 'var(--danger)' }}> (overdue)</span>}</span>
              {b.simulatedPayments && (
                <button className="btn small" disabled={busy} onClick={() => run(async () => { await apiFetch(`/billing/invoices/${i.id}/simulate-payment`, { method: 'POST' }); return `${i.number} marked paid (simulated).`; })}>
                  Pay (simulated)
                </button>
              )}
            </div>
          ))}
          <p className="small muted" style={{ marginBottom: 0 }}>
            {b.simulatedPayments
              ? 'Development mode: “Pay (simulated)” marks the invoice paid without moving money.'
              : 'Pay by M-Pesa or bank transfer quoting the invoice number; our team records the payment.'}
          </p>
        </div>
      )}

      <h2>Plans</h2>
      <div className="stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        {plans.map((p) => {
          const current = p.id === s.plan.id && s.status !== 'CANCELLED';
          const scheduled = s.pendingPlan?.id === p.id;
          return (
            <div key={p.id} className="stat" style={current ? { borderColor: 'var(--primary)', boxShadow: '0 0 0 1px var(--primary)' } : undefined}>
              <div className="label">{p.name}</div>
              <div className="value">{money(p.priceMonthly)}<span className="small muted"> /mo</span></div>
              <div className="small muted" style={{ minHeight: 36 }}>{p.description}</div>
              <ul className="small" style={{ paddingLeft: 18, margin: '8px 0' }}>
                <li>{count(p.maxDocumentsPerMonth, 'document', 'documents')} / month</li>
                <li>{count(p.maxPaymentAccounts, 'payment account', 'payment accounts')}</li>
                <li>{count(p.maxLocations, 'location', 'locations')}</li>
                <li>{count(p.maxUsers, 'user', 'users')}</li>
              </ul>
              {current ? <span className="badge SUBMITTED">Current plan</span>
                : scheduled ? <span className="badge PENDING">Starts next period</span>
                : (
                  <button className="btn small" disabled={busy}
                    onClick={() => run(async () => (await apiFetch('/billing/subscription/plan', { method: 'POST', body: JSON.stringify({ planCode: p.code }) })).message)}>
                    {s.status === 'CANCELLED' ? 'Start' : 'Switch'} to {p.name}
                  </button>
                )}
            </div>
          );
        })}
      </div>
      <p className="small muted">Prices exclude 16% VAT. During the trial a switch is immediate; after that it starts with your next billing period.</p>

      <h2>Invoices from us</h2>
      <div className="card" style={{ padding: 0 }}>
        {invoices.length === 0 ? <div className="empty">No invoices yet{s.status === 'TRIALING' ? ' — the first one is raised when your trial ends' : ''}.</div> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Number</th><th>Period</th><th>Plan</th><th>Status</th><th className="num">Amount</th><th className="num">VAT</th><th className="num">Total</th></tr></thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td>{i.number}</td>
                    <td className="small">{date(i.periodStart)} – {date(i.periodEnd)}</td>
                    <td>{i.plan?.name}</td>
                    <td><span className={`badge ${i.status === 'PAID' ? 'SUBMITTED' : i.status === 'OPEN' ? 'PENDING' : 'NOT_SUBMITTED'}`}>{i.status === 'PAID' ? `Paid ${i.paidAt ? date(i.paidAt) : ''}` : i.status === 'OPEN' ? 'Due' : 'Void'}</span></td>
                    <td className="num">{money(i.amount)}</td>
                    <td className="num">{money(i.vatAmount)}</td>
                    <td className="num">{money(i.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {s.status !== 'CANCELLED' && !s.cancelAtPeriodEnd && (
        <div style={{ marginTop: 8 }}>
          {!confirmCancel ? <button className="btn danger small" onClick={() => setConfirmCancel(true)}>Cancel subscription</button> : (
            <div className="alert info">
              Cancel at the end of {s.status === 'TRIALING' ? 'your trial' : 'this billing period'}? You keep full access until then, and your data stays available afterwards.
              <div className="actions" style={{ marginTop: 8 }}>
                <button className="btn danger small" disabled={busy} onClick={() => { setConfirmCancel(false); run(async () => { await apiFetch('/billing/subscription/cancel', { method: 'POST' }); return 'Cancellation scheduled.'; }); }}>Yes, cancel</button>
                <button className="btn secondary small" onClick={() => setConfirmCancel(false)}>Keep it</button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
