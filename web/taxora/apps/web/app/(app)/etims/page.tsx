'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  apiFetch, DOC_LABEL, dateTime, ETIMS_LABEL, EtimsDevice, EtimsMode, EtimsStatus, EtimsSubmission, money,
} from '../../../lib/api';

type Filter = '' | Exclude<EtimsStatus, 'NOT_SUBMITTED'>;

export default function EtimsPage() {
  const [device, setDevice] = useState<EtimsDevice | null>(null);
  const [modes, setModes] = useState<EtimsMode[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState({ mode: 'SIMULATOR' as EtimsMode, kraPin: '', branchId: '00', deviceSerial: '' });
  const [subs, setSubs] = useState<EtimsSubmission[] | null>(null);
  const [filter, setFilter] = useState<Filter>('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadDevice() {
    const r = await apiFetch('/etims/device');
    setDevice(r.device);
    setModes(r.availableModes);
    if (r.device) setForm({ mode: r.device.mode, kraPin: r.device.kraPin, branchId: r.device.branchId, deviceSerial: r.device.deviceSerial });
    setLoaded(true);
  }

  function loadSubs() {
    setSubs(null);
    apiFetch(`/etims/submissions?limit=100${filter ? `&status=${filter}` : ''}`).then(setSubs).catch((e) => setError(e.message));
  }

  useEffect(() => { loadDevice().catch((e) => { setError(e.message); setLoaded(true); }); }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(loadSubs, [filter]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setError(null); setNotice(null);
    try { await fn(); setNotice(ok); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); }
    finally { setBusy(false); }
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const body: Record<string, string> = { mode: form.mode, kraPin: form.kraPin.trim().toUpperCase(), deviceSerial: form.deviceSerial.trim() };
      if (form.branchId.trim()) body.branchId = form.branchId.trim();
      setDevice(await apiFetch('/etims/device', { method: 'PUT', body: JSON.stringify(body) }));
    }, 'Device saved. Initialize it to start submitting documents.');
  };

  const initialize = () => run(async () => {
    setDevice(await apiFetch('/etims/device/initialize', { method: 'POST' }));
  }, 'Device initialized. Documents you issue from now on are sent to eTIMS.');

  const retry = (invoiceId: string) => run(async () => {
    const s: EtimsSubmission = await apiFetch(`/etims/submissions/${invoiceId}/retry`, { method: 'POST' });
    loadSubs();
    if (s.status !== 'SUBMITTED') throw new Error(s.lastError ?? `Still ${s.status.toLowerCase()}`);
  }, 'Retried — accepted.');

  const sim = (device?.mode ?? form.mode) === 'SIMULATOR';
  const changed = !!device && (device.mode !== form.mode || device.kraPin !== form.kraPin.trim().toUpperCase()
    || device.branchId !== form.branchId.trim() || device.deviceSerial !== form.deviceSerial.trim());

  return (
    <>
      <div className="page-head">
        <div>
          <h1>KRA eTIMS</h1>
          <p className="muted" style={{ margin: 0 }}>Every invoice, credit note and debit note you issue is sent to KRA&apos;s eTIMS and gets a control unit receipt.</p>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      {loaded && sim && (
        <div className="alert info">
          <strong>Simulator mode.</strong> Nothing is sent to KRA. Receipts are generated locally so you can test the flow,
          and every PDF is stamped &ldquo;not valid for tax purposes&rdquo;. Switch to OSCU once KRA has approved your device.
        </div>
      )}

      <form className="card" onSubmit={save}>
        <div className="page-head" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Control unit</h2>
          {device && (
            <div className="actions" style={{ marginTop: 0 }}>
              <span className={`badge ${device.status}`}>{device.status === 'ACTIVE' ? 'Active' : 'Not initialized'}</span>
              {device.mode === 'SIMULATOR' && <span className="badge sim">Simulated</span>}
            </div>
          )}
        </div>

        <div className="form-grid">
          <div className="field">
            <label>Mode</label>
            <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as EtimsMode })}>
              <option value="SIMULATOR">Simulator (testing, not sent to KRA)</option>
              <option value="OSCU" disabled={!modes.includes('OSCU')}>
                KRA OSCU{modes.includes('OSCU') ? '' : ' (not configured on this server)'}
              </option>
            </select>
          </div>
          <div className="field">
            <label>Your KRA PIN</label>
            <input value={form.kraPin} onChange={(e) => setForm({ ...form, kraPin: e.target.value })} placeholder="P051234567A" required />
          </div>
          <div className="field">
            <label>Branch ID</label>
            <input value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} placeholder="00" />
          </div>
          <div className="field">
            <label>Device serial number</label>
            <input value={form.deviceSerial} onChange={(e) => setForm({ ...form, deviceSerial: e.target.value })}
              placeholder={sim ? 'Any value, e.g. TEST-001' : 'From KRA’s OSCU approval'} required />
          </div>
        </div>

        {changed && device?.status === 'ACTIVE' && (
          <p className="small" style={{ color: 'var(--warn)', marginBottom: 0 }}>
            Saving these changes deactivates the device until you initialize it again. Documents issued in between won&apos;t be submitted.
          </p>
        )}

        <div className="actions">
          <button className="btn secondary" type="submit" disabled={busy}>{device ? 'Save changes' : 'Save device'}</button>
          {device && (
            <button className="btn" type="button" onClick={initialize} disabled={busy || changed}>
              {device.status === 'ACTIVE' ? 'Re-initialize' : 'Initialize device'}
            </button>
          )}
        </div>

        {device?.status === 'ACTIVE' && (
          <dl className="kv" style={{ marginTop: 16 }}>
            <dt>Control unit ID</dt><dd>{device.sdcId}</dd>
            {device.mrcNo && <><dt>MRC number</dt><dd>{device.mrcNo}</dd></>}
            <dt>Last eTIMS invoice no.</dt><dd>{device.lastInvoiceNo}</dd>
            {device.initializedAt && <><dt>Initialized</dt><dd>{dateTime(device.initializedAt)}</dd></>}
          </dl>
        )}
      </form>

      <div className="page-head" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>Submissions</h2>
        <select style={{ width: 'auto' }} value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
          <option value="">All</option>
          <option value="FAILED">Failed</option>
          <option value="PENDING">Pending</option>
          <option value="SUBMITTED">Accepted</option>
        </select>
      </div>

      <div className="card" style={{ padding: 0 }}>
        {!subs ? <div className="empty">Loading…</div> : subs.length === 0 ? (
          <div className="empty">{filter ? 'No submissions with this status.' : 'Nothing submitted yet. Issue a document after initializing the device.'}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Document</th><th>eTIMS no.</th><th>Status</th><th>CU invoice no.</th><th className="num">Total</th><th>Detail</th><th /></tr></thead>
              <tbody>
                {subs.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <Link href={`/invoices/${s.invoiceId}`}>{s.invoice?.number ?? '—'}</Link>
                      <div className="small muted">{s.invoice ? DOC_LABEL[s.invoice.type] : ''}</div>
                    </td>
                    <td className="num">{s.traderInvoiceNo}</td>
                    <td>
                      <span className={`badge ${s.status}`}>{ETIMS_LABEL[s.status]}</span>
                      {s.mode === 'SIMULATOR' && <div className="small muted">simulated</div>}
                    </td>
                    <td className="small">{s.cuInvoiceNo ?? '—'}</td>
                    <td className="num">{s.invoice ? money(s.invoice.total, s.invoice.currency) : ''}</td>
                    <td className="small">
                      {s.status === 'SUBMITTED' && s.submittedAt && `Accepted ${dateTime(s.submittedAt)}`}
                      {s.status !== 'SUBMITTED' && s.lastError && <span style={{ color: s.status === 'FAILED' ? 'var(--danger)' : 'var(--warn)' }}>{s.lastError}</span>}
                      {s.status === 'PENDING' && <div className="muted">Attempt {s.attempts}; next try {dateTime(s.nextAttemptAt)}</div>}
                      {s.status === 'FAILED' && <div className="muted">Gave up after {s.attempts} attempt{s.attempts === 1 ? '' : 's'}</div>}
                    </td>
                    <td>{s.status === 'FAILED' && <button className="btn small" disabled={busy} onClick={() => retry(s.invoiceId!)}>Retry</button>}</td>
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
