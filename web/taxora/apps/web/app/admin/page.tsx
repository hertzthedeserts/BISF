'use client';
import { useEffect, useState } from 'react';
import { Fragment } from 'react';
import { adminFetch, date, dateTime, money, SUBSCRIPTION_LABEL, SubscriptionStatus } from '../../lib/api';

interface TenantDetail {
  id: string; status: string; suspendedAt: string | null;
  subscription: { status: SubscriptionStatus; trialEndsAt: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean;
    plan: { name: string; priceMonthly: string }; pendingPlan: { name: string } | null } | null;
  _count: { users: number; invoices: number; paymentAccounts: number; businessLocations: number };
  billingInvoices: { id: string; number: string; total: string; status: string; dueAt: string; paidAt: string | null; paymentReference: string | null }[];
}

const TENANT_STATUS_LABEL: Record<string, string> = { ACTIVE: 'Active', SUSPENDED: 'Suspended', CLOSED: 'Closed' };

/** Read-only detail for one business: subscription, counts and its platform invoices. */
function TenantDetailRow({ id }: { id: string }) {
  const [d, setD] = useState<TenantDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { adminFetch(`/tenants/${id}`).then(setD).catch((e) => setErr(e.message)); }, [id]);
  if (err) return <div className="alert error">{err}</div>;
  if (!d) return <span className="muted small">Loading…</span>;
  const s = d.subscription;
  return (
    <div className="form-grid">
      <dl className="kv">
        <dt>Plan</dt><dd style={{ fontFamily: 'inherit' }}>{s ? `${s.plan.name} · ${money(s.plan.priceMonthly)}/mo` : 'No subscription yet'}{s?.pendingPlan && ` → ${s.pendingPlan.name} next period`}</dd>
        {s && <><dt>Subscription</dt><dd style={{ fontFamily: 'inherit' }}>{SUBSCRIPTION_LABEL[s.status]}
          {s.status === 'TRIALING' ? ` until ${date(s.trialEndsAt)}` : s.currentPeriodEnd ? ` · period ends ${date(s.currentPeriodEnd)}` : ''}
          {s.cancelAtPeriodEnd && ' · cancels at period end'}</dd></>}
        <dt>Users</dt><dd>{d._count.users}</dd>
        <dt>Documents</dt><dd>{d._count.invoices}</dd>
        <dt>Payment accounts</dt><dd>{d._count.paymentAccounts}</dd>
        <dt>Locations</dt><dd>{d._count.businessLocations}</dd>
      </dl>
      <div>
        <strong className="small">Platform invoices</strong>
        {d.billingInvoices.length === 0 ? <div className="small muted">None yet.</div> : d.billingInvoices.map((i) => (
          <div key={i.id} className="small">{i.number} · {money(i.total)} · {i.status === 'PAID' ? `paid ${i.paidAt ? date(i.paidAt) : ''}${i.paymentReference ? ` (${i.paymentReference})` : ''}` : `${i.status.toLowerCase()}, due ${date(i.dueAt)}`}</div>
        ))}
      </div>
    </div>
  );
}

interface AdminTenant {
  id: string; name: string; slug: string; status: 'ACTIVE' | 'SUSPENDED' | 'CLOSED'; createdAt: string; suspensionReason: string | null;
  subscription: { status: string; trialEndsAt: string; currentPeriodEnd: string | null; plan: { code: string; name: string } } | null;
  _count: { users: number };
}
interface AdminInvoice { id: string; number: string; total: string; dueAt: string; status: string; tenantId: string; tenant: { name: string; slug: string }; plan: { name: string } }
interface AuditRow { id: string; action: string; createdAt: string; targetTenantId: string | null; admin: { email: string } | null; details: Record<string, unknown> | null }

/**
 * Platform console: tenants (metadata only), suspension, recording platform
 * payments, and the admin audit trail. Uses its own token (platformToken).
 */
export default function AdminPage() {
  const [ready, setReady] = useState(false);
  const [tenants, setTenants] = useState<AdminTenant[]>([]);
  const [invoices, setInvoices] = useState<AdminInvoice[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [suspending, setSuspending] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [paying, setPaying] = useState<string | null>(null);
  const [pay, setPay] = useState({ method: 'MPESA', reference: '' });
  const [openTenant, setOpenTenant] = useState<string | null>(null);

  async function load(q = search) {
    const [t, i, a] = await Promise.all([
      adminFetch(`/tenants${q.trim() ? `?search=${encodeURIComponent(q.trim())}` : ''}`), adminFetch('/billing-invoices?status=OPEN'), adminFetch('/audit'),
    ]);
    setTenants(t); setInvoices(i); setAudit(a.slice(0, 30));
  }

  useEffect(() => {
    if (!sessionStorage.getItem('platformToken')) { window.location.href = '/admin/login'; return; }
    setReady(true);
    load().catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(fn: () => Promise<string | void>) {
    setBusy(true); setError(null); setNotice(null);
    try { const m = await fn(); if (m) setNotice(m); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); }
    finally { setBusy(false); }
  }

  if (!ready) return <main className="content">Loading…</main>;

  return (
    <main className="content" style={{ margin: '0 auto' }}>
      <div className="page-head">
        <div>
          <h1>Platform admin</h1>
          <p className="muted" style={{ margin: 0 }}>Businesses, subscriptions and platform payments. Business records (customers, invoices) are not visible here by design.</p>
        </div>
        <button className="btn secondary small" onClick={() => { sessionStorage.removeItem('platformToken'); window.location.href = '/admin/login'; }}>Sign out</button>
      </div>
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '16px 20px 0' }} className="page-head">
          <h2 style={{ margin: 0 }}>Platform invoices due ({invoices.length})</h2>
        </div>
        {invoices.length === 0 ? <div className="empty">Nothing outstanding.</div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Invoice</th><th>Business</th><th>Plan</th><th>Due</th><th className="num">Total</th><th /></tr></thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td>{i.number}</td><td>{i.tenant.name}<div className="small muted">{i.tenant.slug}</div></td><td>{i.plan.name}</td>
                  <td className="small">{date(i.dueAt)}{new Date(i.dueAt) < new Date() && <span style={{ color: 'var(--danger)' }}> overdue</span>}</td>
                  <td className="num">{money(i.total)}</td>
                  <td>
                    {paying !== i.id ? <button className="btn small" onClick={() => { setPaying(i.id); setPay({ method: 'MPESA', reference: '' }); }}>Record payment</button> : (
                      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); run(async () => { await adminFetch(`/billing-invoices/${i.id}/mark-paid`, { method: 'POST', body: JSON.stringify(pay) }); setPaying(null); return `${i.number} marked paid.`; }); }}>
                        <select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })} aria-label="Method"><option value="MPESA">M-Pesa</option><option value="BANK">Bank</option><option value="OTHER">Other</option></select>
                        <input required placeholder="Reference" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} style={{ width: 130 }} />
                        <button className="btn small" disabled={busy}>Save</button>
                        <button className="btn secondary small" type="button" onClick={() => setPaying(null)}>Cancel</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>

      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '16px 20px 0' }} className="page-head">
          <h2 style={{ margin: 0 }}>Businesses</h2>
          <form className="inline-form" style={{ marginTop: 0 }} onSubmit={(e) => { e.preventDefault(); load(search).catch((er) => setError(er.message)); }}>
            <input placeholder="Search name or slug" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
            <button className="btn secondary small">Search</button>
          </form>
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>Business</th><th>Plan</th><th>Subscription</th><th className="num">Users</th><th>Status</th><th /></tr></thead>
          <tbody>
            {tenants.map((t) => (
              <Fragment key={t.id}>
              <tr className={openTenant === t.id ? 'expanded' : undefined}>
                <td>
                  <button className="link-btn" style={{ color: 'var(--primary)', fontWeight: 600 }} onClick={() => setOpenTenant(openTenant === t.id ? null : t.id)}
                    aria-expanded={openTenant === t.id}>{t.name}</button>
                  <div className="small muted">{t.slug} · since {date(t.createdAt)}</div>
                </td>
                <td>{t.subscription?.plan.name ?? '—'}</td>
                <td className="small">
                  {t.subscription ? SUBSCRIPTION_LABEL[t.subscription.status as SubscriptionStatus] ?? t.subscription.status : 'Not started'}
                  {t.subscription?.status === 'TRIALING' && ` until ${date(t.subscription.trialEndsAt)}`}
                </td>
                <td className="num">{t._count.users}</td>
                <td><span className={`badge ${t.status === 'ACTIVE' ? 'SUBMITTED' : 'FAILED'}`}>{TENANT_STATUS_LABEL[t.status] ?? t.status}</span>{t.suspensionReason && <div className="small muted">{t.suspensionReason}</div>}</td>
                <td>
                  {t.status === 'ACTIVE' ? (
                    suspending !== t.id ? <button className="btn danger small" onClick={() => { setSuspending(t.id); setReason(''); }}>Suspend</button> : (
                      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); run(async () => { await adminFetch(`/tenants/${t.id}/suspend`, { method: 'POST', body: JSON.stringify({ reason }) }); setSuspending(null); return `${t.name} suspended.`; }); }}>
                        <input required minLength={3} placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: 160 }} />
                        <button className="btn danger small" disabled={busy}>Suspend</button>
                        <button className="btn secondary small" type="button" onClick={() => setSuspending(null)}>Cancel</button>
                      </form>
                    )
                  ) : <button className="btn small" disabled={busy} onClick={() => run(async () => { await adminFetch(`/tenants/${t.id}/reactivate`, { method: 'POST' }); return `${t.name} reactivated.`; })}>Reactivate</button>}
                </td>
              </tr>
              {openTenant === t.id && <tr className="expanded"><td colSpan={6}><TenantDetailRow id={t.id} /></td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table></div>
      </div>

      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '16px 20px 0' }}><h2>Recent admin activity</h2></div>
        <table>
          <tbody>
            {audit.map((a) => (
              <tr key={a.id}><td className="small">{dateTime(a.createdAt)}</td><td className="small">{a.admin?.email ?? '—'}</td><td className="small"><code>{a.action}</code></td>
                <td className="small muted">{a.details && Object.keys(a.details).length ? JSON.stringify(a.details) : ''}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
