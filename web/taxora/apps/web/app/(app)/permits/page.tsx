'use client';
import { Fragment, useEffect, useRef, useState } from 'react';
import {
  apiFetch, apiUpload, BusinessLocation, date, money, openAuthedFile, Permit, PERMIT_KIND_LABEL, PERMIT_STATUS_LABEL,
  PermitKind, PermitsSummary, PermitStatus,
} from '../../../lib/api';

const KINDS = Object.keys(PERMIT_KIND_LABEL) as PermitKind[];
const EMPTY_PERMIT = {
  locationId: '', kind: 'SINGLE_BUSINESS_PERMIT' as PermitKind, name: '', issuingAuthority: '', permitNumber: '',
  validFrom: '', validUntil: '', feePaid: '', feePaidOn: '', paymentReference: '', renewalLeadDays: '30',
};

/** Only send fields the person filled in. */
function compact(o: Record<string, string>) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, k === 'renewalLeadDays' ? Number(v) : v.trim()]));
}

export default function PermitsPage() {
  const [summary, setSummary] = useState<PermitsSummary | null>(null);
  const [locations, setLocations] = useState<BusinessLocation[]>([]);
  const [counties, setCounties] = useState<string[]>([]);
  const [permits, setPermits] = useState<Permit[] | null>(null);
  const [filter, setFilter] = useState<'' | PermitStatus>('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showLoc, setShowLoc] = useState(false);
  const [loc, setLoc] = useState({ name: '', county: 'Nairobi', town: '' });
  const [showPermit, setShowPermit] = useState(false);
  const [form, setForm] = useState(EMPTY_PERMIT);
  const [open, setOpen] = useState<string | null>(null);

  async function load() {
    const [s, l, c, p] = await Promise.all([
      apiFetch('/permits/summary'), apiFetch('/permits/locations'), apiFetch('/permits/counties'),
      apiFetch(`/permits${filter ? `?status=${filter}` : ''}`),
    ]);
    setSummary(s); setLocations(l); setCounties(c); setPermits(p);
    if (!l.length) setShowLoc(true);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load().catch((e) => setError(e.message)); }, [filter]);

  async function run(fn: () => Promise<string | void>) {
    setBusy(true); setError(null); setNotice(null);
    try { const m = await fn(); if (m) setNotice(m); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); }
    finally { setBusy(false); }
  }

  const addLocation = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      await apiFetch('/permits/locations', { method: 'POST', body: JSON.stringify(compact(loc)) });
      setLoc({ name: '', county: 'Nairobi', town: '' }); setShowLoc(false);
      return 'Location added.';
    });
  };

  const addPermit = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const body = compact({ ...form, locationId: form.locationId || locations[0]?.id || '' });
      await apiFetch('/permits', { method: 'POST', body: JSON.stringify(body) });
      setForm(EMPTY_PERMIT); setShowPermit(false);
      return 'Permit saved.';
    });
  };

  const active = locations.filter((l) => l.isActive);

  /** Opens a permit's details and scrolls to it (the list may be filtered, so clear the filter first). */
  function focusPermit(id: string) {
    if (filter && !permits?.some((p) => p.id === id)) setFilter('');
    setOpen(id);
    setTimeout(() => document.getElementById(`permit-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>County permits</h1>
          <p className="muted" style={{ margin: 0 }}>Every licence each of your locations needs, when it expires, and a copy of it.</p>
        </div>
        {active.length > 0 && !showPermit && <button className="btn" onClick={() => setShowPermit(true)}>+ Add permit</button>}
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      {summary && (
        <div className="stats">
          <div className="stat"><div className="label">Expired</div><div className="value" style={{ color: summary.counts.EXPIRED ? 'var(--danger)' : undefined }}>{summary.counts.EXPIRED}</div></div>
          <div className="stat"><div className="label">Expiring soon</div><div className="value" style={{ color: summary.counts.EXPIRING ? 'var(--warn)' : undefined }}>{summary.counts.EXPIRING}</div></div>
          <div className="stat"><div className="label">Valid now</div><div className="value">{summary.counts.ACTIVE + summary.counts.EXPIRING}</div>
            <div className="small muted">
              {summary.counts.EXPIRING > 0 && `incl. ${summary.counts.EXPIRING} expiring soon · `}{summary.counts.PENDING} applied for
            </div></div>
          <div className="stat"><div className="label">Fees paid in {summary.year}</div><div className="value">{money(summary.feesThisYear)}</div></div>
        </div>
      )}

      {summary && summary.needsAction.length > 0 && (
        <div className="alert info">
          <strong>Needs action:</strong>{' '}
          {summary.needsAction.map((p, i) => (
            <span key={p.id}>{i > 0 && ' · '}
              <button className="link-btn" style={{ color: 'inherit', textDecoration: 'underline' }} onClick={() => focusPermit(p.id)}>{p.name}</button>
              {' '}({p.location.name}: {p.status === 'PENDING' ? 'awaiting issue'
                : p.status === 'EXPIRED' ? `expired ${Math.abs(p.daysUntilExpiry ?? 0)} day${Math.abs(p.daysUntilExpiry ?? 0) === 1 ? '' : 's'} ago`
                : p.daysUntilExpiry === 0 ? 'expires today' : `expires in ${p.daysUntilExpiry} day${p.daysUntilExpiry === 1 ? '' : 's'}`})
            </span>
          ))}
        </div>
      )}

      <div className="card">
        <div className="page-head" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Locations</h2>
          <button className="btn secondary small" onClick={() => setShowLoc(!showLoc)}>{showLoc ? 'Cancel' : '+ Add location'}</button>
        </div>
        {showLoc && (
          <form className="inline-form" onSubmit={addLocation} style={{ marginBottom: 10 }}>
            <input required placeholder="Name, e.g. Head office" value={loc.name} onChange={(e) => setLoc({ ...loc, name: e.target.value })} />
            <select value={loc.county} onChange={(e) => setLoc({ ...loc, county: e.target.value })} aria-label="County">
              {counties.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input placeholder="Town (optional)" value={loc.town} onChange={(e) => setLoc({ ...loc, town: e.target.value })} />
            <button className="btn small" disabled={busy}>Add location</button>
          </form>
        )}
        {locations.length === 0 ? <p className="muted small" style={{ margin: 0 }}>Add the places you operate from; permits are per location.</p> : (
          <div className="actions" style={{ marginTop: 0 }}>
            {locations.map((l) => (
              <span key={l.id} className="badge type" style={{ fontWeight: 500 }}>
                {l.name} · {l.county}{l.town ? `, ${l.town}` : ''}{!l.isActive && ' (inactive)'}
              </span>
            ))}
          </div>
        )}
      </div>

      {showPermit && (
        <form className="card" onSubmit={addPermit}>
          <h2>New permit</h2>
          <div className="form-grid">
            <div className="field"><label>Location</label>
              <select value={form.locationId || active[0]?.id} onChange={(e) => setForm({ ...form, locationId: e.target.value })}>
                {active.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.county})</option>)}
              </select></div>
            <div className="field"><label>Type</label>
              <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as PermitKind })}>
                {KINDS.map((k) => <option key={k} value={k}>{PERMIT_KIND_LABEL[k]}</option>)}
              </select></div>
            <div className="field"><label>Name *</label>
              <input required value={form.name} placeholder="e.g. Single Business Permit 2026" onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="field"><label>Issued by *</label>
              <input required value={form.issuingAuthority} placeholder="e.g. Nairobi City County" onChange={(e) => setForm({ ...form, issuingAuthority: e.target.value })} /></div>
            <div className="field"><label>Permit number</label>
              <input value={form.permitNumber} placeholder="Leave blank if applied, not issued" onChange={(e) => setForm({ ...form, permitNumber: e.target.value })} /></div>
            <div className="field"><label>Valid from</label><input type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} /></div>
            <div className="field"><label>Valid until</label><input type="date" value={form.validUntil} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} /></div>
            <div className="field"><label>Warn me (days before)</label><input type="number" min={0} max={365} value={form.renewalLeadDays} onChange={(e) => setForm({ ...form, renewalLeadDays: e.target.value })} /></div>
            <div className="field"><label>Fee paid (KES)</label><input inputMode="decimal" value={form.feePaid} placeholder="e.g. 15000" onChange={(e) => setForm({ ...form, feePaid: e.target.value })} /></div>
            <div className="field"><label>Paid on</label><input type="date" value={form.feePaidOn} onChange={(e) => setForm({ ...form, feePaidOn: e.target.value })} /></div>
            <div className="field"><label>Payment reference</label><input value={form.paymentReference} placeholder="County receipt or M-Pesa code" onChange={(e) => setForm({ ...form, paymentReference: e.target.value })} /></div>
          </div>
          <div className="actions">
            <button className="btn" disabled={busy}>Save permit</button>
            <button className="btn secondary" type="button" onClick={() => setShowPermit(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="page-head" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>Permits</h2>
        <select style={{ width: 'auto' }} value={filter} onChange={(e) => setFilter(e.target.value as '' | PermitStatus)}>
          <option value="">All</option>
          {(Object.keys(PERMIT_STATUS_LABEL) as PermitStatus[]).map((s) => <option key={s} value={s}>{PERMIT_STATUS_LABEL[s]}</option>)}
        </select>
      </div>

      <div className="card" style={{ padding: 0 }}>
        {!permits ? <div className="empty">Loading…</div> : permits.length === 0 ? (
          <div className="empty">{filter ? 'No permits with this status.' : 'No permits yet.'}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Permit</th><th>Location</th><th>Valid until</th><th>Status</th><th className="num">Fee</th><th>Files</th></tr></thead>
              <tbody>
                {permits.map((p) => (
                  <Fragment key={p.id}>
                    <tr id={`permit-${p.id}`} className={`clickable${open === p.id ? ' expanded' : ''}`} onClick={() => setOpen(open === p.id ? null : p.id)}>
                      <td><strong>{p.name}</strong><div className="small muted">{PERMIT_KIND_LABEL[p.kind]} · {p.issuingAuthority}{p.permitNumber && ` · No. ${p.permitNumber}`}</div></td>
                      <td className="small">{p.location.name}<div className="muted">{p.location.county}</div></td>
                      <td className="small">{p.validUntil ? date(p.validUntil) : '—'}
                        {p.daysUntilExpiry !== null && p.status !== 'RENEWED' && <div className="muted">{p.daysUntilExpiry < 0 ? `${-p.daysUntilExpiry} days ago` : `${p.daysUntilExpiry} days left`}</div>}</td>
                      <td><span className={`badge ${p.status}`}>{PERMIT_STATUS_LABEL[p.status]}</span></td>
                      <td className="num">{p.feePaid ? money(p.feePaid) : '—'}</td>
                      <td className="small">{p._count?.documents ?? 0}</td>
                    </tr>
                    {open === p.id && (
                      <tr className="expanded"><td colSpan={6}><PermitDetail id={p.id} busy={busy} run={run} /></td></tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function PermitDetail({ id, busy, run }: { id: string; busy: boolean; run: (fn: () => Promise<string | void>) => Promise<void> }) {
  const [p, setP] = useState<Permit | null>(null);
  const [renewing, setRenewing] = useState(false);
  const [r, setR] = useState({ name: '', permitNumber: '', validFrom: '', validUntil: '', feePaid: '', feePaidOn: '', paymentReference: '' });
  const fileRef = useRef<HTMLInputElement>(null);
  const reload = () => apiFetch(`/permits/${id}`).then(setP);
  useEffect(() => { reload().catch(() => {}); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id]);

  if (!p) return <span className="muted small">Loading…</span>;

  const upload = (e: React.FormEvent) => {
    e.preventDefault();
    const f = fileRef.current?.files?.[0];
    if (!f) return;
    run(async () => { await apiUpload(`/permits/${id}/documents`, f); if (fileRef.current) fileRef.current.value = ''; await reload(); return `Attached ${f.name}.`; });
  };
  const renew = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => { await apiFetch(`/permits/${id}/renew`, { method: 'POST', body: JSON.stringify(compact(r)) }); setRenewing(false); return 'Renewal recorded.'; });
  };

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <dl className="kv">
        {p.validFrom && <><dt>Valid from</dt><dd>{date(p.validFrom)}</dd></>}
        {p.feePaidOn && <><dt>Fee paid on</dt><dd>{date(p.feePaidOn)}{p.paymentReference && ` · ref ${p.paymentReference}`}</dd></>}
        <dt>Warning</dt><dd>{p.renewalLeadDays} days before expiry</dd>
        {p.replacesPermit && <><dt>Renews</dt><dd>{p.replacesPermit.name}{p.replacesPermit.validUntil && ` (to ${date(p.replacesPermit.validUntil)})`}</dd></>}
        {p.notes && <><dt>Notes</dt><dd style={{ fontFamily: 'inherit' }}>{p.notes}</dd></>}
      </dl>

      <div style={{ marginTop: 12 }}>
        <strong className="small">Files</strong>
        {p.documents?.length ? p.documents.map((d) => (
          <div key={d.id} className="small">
            <button className="link-btn" style={{ color: 'var(--primary)' }} onClick={() => openAuthedFile(`/permits/${id}/documents/${d.id}`)}>{d.fileName}</button>
            <span className="muted"> · {(d.sizeBytes / 1024).toFixed(0)} KB · {date(d.createdAt)} </span>
            <button className="link-btn small" disabled={busy} onClick={() => run(async () => { await apiFetch(`/permits/${id}/documents/${d.id}`, { method: 'DELETE' }); await reload(); })}>remove</button>
          </div>
        )) : <div className="small muted">No scan attached yet.</div>}
        <form className="inline-form" onSubmit={upload}>
          <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" ref={fileRef} aria-label="Permit scan" />
          <button className="btn secondary small" disabled={busy}>Attach scan</button>
          <span className="small muted">PDF, PNG or JPEG, up to 5 MB</span>
        </form>
      </div>

      {p.status !== 'RENEWED' && (
        <div style={{ marginTop: 12 }}>
          {!renewing ? <button className="btn small" onClick={() => { setRenewing(true); setR({ ...r, name: p.name }); }}>Record renewal</button> : (
            <form onSubmit={renew}>
              <div className="form-grid">
                <div className="field"><label>Name</label><input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} /></div>
                <div className="field"><label>New permit number</label><input value={r.permitNumber} onChange={(e) => setR({ ...r, permitNumber: e.target.value })} /></div>
                <div className="field"><label>Valid from</label><input type="date" value={r.validFrom} onChange={(e) => setR({ ...r, validFrom: e.target.value })} /></div>
                <div className="field"><label>Valid until</label><input type="date" value={r.validUntil} onChange={(e) => setR({ ...r, validUntil: e.target.value })} /></div>
                <div className="field"><label>Fee paid (KES)</label><input inputMode="decimal" value={r.feePaid} onChange={(e) => setR({ ...r, feePaid: e.target.value })} /></div>
                <div className="field"><label>Paid on</label><input type="date" value={r.feePaidOn} onChange={(e) => setR({ ...r, feePaidOn: e.target.value })} /></div>
              </div>
              <div className="actions">
                <button className="btn small" disabled={busy}>Save renewal</button>
                <button className="btn secondary small" type="button" onClick={() => setRenewing(false)}>Cancel</button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
