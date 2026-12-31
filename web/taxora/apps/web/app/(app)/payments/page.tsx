'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  apiFetch, apiUpload, date, dateTime, ImportResult, LINE_LABEL, LineStatus, money, OpenDocument, PaymentAccount,
  PaymentsSummary, StatementLine,
} from '../../../lib/api';

type Filter = '' | LineStatus | 'OPEN';

export default function PaymentsPage() {
  const [summary, setSummary] = useState<PaymentsSummary | null>(null);
  const [accounts, setAccounts] = useState<PaymentAccount[]>([]);
  const [lines, setLines] = useState<StatementLine[] | null>(null);
  const [openDocs, setOpenDocs] = useState<OpenDocument[]>([]);
  const [filter, setFilter] = useState<Filter>('OPEN');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastImport, setLastImport] = useState<ImportResult | null>(null);

  const [newAcc, setNewAcc] = useState({ kind: 'MPESA' as 'MPESA' | 'BANK', name: '', identifier: '' });
  const [showNewAcc, setShowNewAcc] = useState(false);
  const [uploadAcc, setUploadAcc] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  async function loadAll() {
    const [s, a, o] = await Promise.all([
      apiFetch('/payments/summary'), apiFetch('/payments/accounts'), apiFetch('/payments/open-documents'),
    ]);
    setSummary(s); setAccounts(a); setOpenDocs(o);
    if (!uploadAcc && a.length) setUploadAcc(a[0].id);
    if (!a.length) setShowNewAcc(true);
  }

  async function loadLines() {
    setLines(null);
    // "Needs attention" = unmatched + part matched: two calls, merged newest first.
    const fetchStatus = (s: LineStatus) => apiFetch(`/payments/lines?status=${s}&limit=200`);
    const data: StatementLine[] = filter === 'OPEN'
      ? [...await fetchStatus('UNMATCHED'), ...await fetchStatus('PARTIAL')]
          .sort((x, y) => y.transactionDate.localeCompare(x.transactionDate))
      : await apiFetch(`/payments/lines?limit=200${filter ? `&status=${filter}` : ''}`);
    setLines(data);
  }

  const refresh = () => Promise.all([loadAll(), loadLines()]);

  useEffect(() => { loadAll().catch((e) => setError(e.message)); }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadLines().catch((e) => setError(e.message)); }, [filter]);

  async function run(fn: () => Promise<string | void>) {
    setBusy(true); setError(null); setNotice(null);
    try { const msg = await fn(); if (msg) setNotice(msg); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); }
    finally { setBusy(false); }
  }

  const createAccount = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const body: Record<string, string> = { kind: newAcc.kind, name: newAcc.name.trim() };
      if (newAcc.identifier.trim()) body.identifier = newAcc.identifier.trim();
      const acc: PaymentAccount = await apiFetch('/payments/accounts', { method: 'POST', body: JSON.stringify(body) });
      setUploadAcc(acc.id);
      setNewAcc({ kind: 'MPESA', name: '', identifier: '' });
      setShowNewAcc(false);
      return `Added ${acc.name}.`;
    });
  };

  const upload = (e: React.FormEvent) => {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return setError('Choose a CSV file first');
    run(async () => {
      const r: ImportResult = await apiUpload(`/payments/accounts/${uploadAcc}/imports`, file);
      setLastImport(r);
      if (fileRef.current) fileRef.current.value = '';
      setFilter('OPEN');
    });
  };

  const allocate = (lineId: string, invoiceId: string, amount: string, source: 'MANUAL' | 'SUGGESTION') => run(async () => {
    await apiFetch(`/payments/lines/${lineId}/allocations`, { method: 'POST', body: JSON.stringify({ invoiceId, amount, source }) });
  });
  const unallocate = (id: string) => run(async () => { await apiFetch(`/payments/allocations/${id}`, { method: 'DELETE' }); });
  const ignore = (lineId: string, reason: string) => run(async () => {
    await apiFetch(`/payments/lines/${lineId}/ignore`, { method: 'POST', body: JSON.stringify({ reason }) });
  });
  const unignore = (lineId: string) => run(async () => { await apiFetch(`/payments/lines/${lineId}/unignore`, { method: 'POST' }); });

  const selected = accounts.find((a) => a.id === uploadAcc);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Payments</h1>
          <p className="muted" style={{ margin: 0 }}>Upload M-Pesa and bank statements and match the money to your invoices.</p>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      {summary && (
        <div className="stats">
          <div className="stat"><div className="label">Customers owe</div><div className="value">{money(summary.outstandingAmount)}</div>
            <div className="small muted">{summary.openDocuments} open document{summary.openDocuments === 1 ? '' : 's'}</div></div>
          <div className="stat"><div className="label">Unmatched money</div><div className="value">{money(summary.unallocatedAmount)}</div>
            <div className="small muted">{summary.lines.UNMATCHED + summary.lines.PARTIAL} payment{summary.lines.UNMATCHED + summary.lines.PARTIAL === 1 ? '' : 's'} to match</div></div>
          <div className="stat"><div className="label">Matched</div><div className="value">{summary.lines.MATCHED}</div>
            <div className="small muted">{summary.lines.IGNORED} ignored</div></div>
        </div>
      )}

      <div className="card">
        <div className="page-head" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Import a statement</h2>
          <button className="btn secondary small" onClick={() => setShowNewAcc(!showNewAcc)}>{showNewAcc ? 'Cancel' : '+ Add account'}</button>
        </div>

        {showNewAcc && (
          <form onSubmit={createAccount} className="inline-form" style={{ marginBottom: 14 }}>
            <select value={newAcc.kind} onChange={(e) => setNewAcc({ ...newAcc, kind: e.target.value as 'MPESA' | 'BANK' })}>
              <option value="MPESA">M-Pesa paybill / till</option>
              <option value="BANK">Bank account</option>
            </select>
            <input required placeholder={newAcc.kind === 'MPESA' ? 'Name, e.g. Paybill 123456' : 'Name, e.g. Equity current'}
              value={newAcc.name} onChange={(e) => setNewAcc({ ...newAcc, name: e.target.value })} />
            <input placeholder={newAcc.kind === 'MPESA' ? 'Paybill/till no. (optional)' : 'Account no. (optional)'}
              value={newAcc.identifier} onChange={(e) => setNewAcc({ ...newAcc, identifier: e.target.value })} />
            <button className="btn small" disabled={busy}>Add account</button>
          </form>
        )}

        {accounts.length > 0 ? (
          <form onSubmit={upload} className="inline-form">
            <select value={uploadAcc} onChange={(e) => setUploadAcc(e.target.value)}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.kind === 'MPESA' ? 'M-Pesa' : 'Bank'})</option>)}
            </select>
            <input type="file" accept=".csv,text/csv" ref={fileRef} />
            <button className="btn" disabled={busy}>{busy ? 'Working…' : 'Upload'}</button>
          </form>
        ) : <p className="muted small">Add an account first.</p>}

        <p className="small muted" style={{ marginBottom: 0 }}>
          {selected?.kind === 'BANK'
            ? 'Bank CSV: needs a Date column and a Credit (money in) or signed Amount column. Reference/Narration columns help matching.'
            : 'M-Pesa: export the statement as CSV from the M-Pesa business portal (Org portal → Statements). Ask customers to put the invoice number as the account number so payments match automatically.'}
          {' '}Uploading an overlapping statement is safe; payments already imported are skipped.
        </p>

        {lastImport && (
          <div className="alert success" style={{ marginTop: 14, marginBottom: 0 }}>
            <strong>{lastImport.fileName}:</strong> {lastImport.importedCount} new payment{lastImport.importedCount === 1 ? '' : 's'},{' '}
            {lastImport.autoMatchedCount} matched automatically
            {lastImport.duplicateCount > 0 && `, ${lastImport.duplicateCount} already imported`}
            {lastImport.skippedCount > 0 && `, ${lastImport.skippedCount} skipped (money out, failed or repeated)`}.
          </div>
        )}
      </div>

      <div className="page-head" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>Payments received</h2>
        <select style={{ width: 'auto' }} value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
          <option value="OPEN">Needs matching</option>
          <option value="MATCHED">Matched</option>
          <option value="IGNORED">Ignored</option>
          <option value="">All</option>
        </select>
      </div>

      <div className="card" style={{ padding: 0 }}>
        {!lines ? <div className="empty">Loading…</div> : lines.length === 0 ? (
          <div className="empty">{filter === 'OPEN' ? 'Nothing to match. Upload a statement to bring in new payments.' : 'No payments here.'}</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>From / reference</th><th className="num">Amount</th><th>Status</th><th style={{ width: '42%' }}>Match</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <LineRow key={l.id} line={l} openDocs={openDocs} busy={busy}
                    onAllocate={allocate} onUnallocate={unallocate} onIgnore={ignore} onUnignore={unignore} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function LineRow({ line: l, openDocs, busy, onAllocate, onUnallocate, onIgnore, onUnignore }: {
  line: StatementLine; openDocs: OpenDocument[]; busy: boolean;
  onAllocate: (lineId: string, invoiceId: string, amount: string, source: 'MANUAL' | 'SUGGESTION') => void;
  onUnallocate: (allocationId: string) => void;
  onIgnore: (lineId: string, reason: string) => void;
  onUnignore: (lineId: string) => void;
}) {
  const [manual, setManual] = useState(false);
  const [ignoring, setIgnoring] = useState(false);
  const [reason, setReason] = useState('');
  const [docId, setDocId] = useState('');
  const [amount, setAmount] = useState('');
  const open = l.status === 'UNMATCHED' || l.status === 'PARTIAL';
  const ccy = l.account.currency;

  function pickDoc(id: string) {
    setDocId(id);
    const d = openDocs.find((x) => x.id === id);
    if (d) setAmount(Math.min(Number(l.unallocatedAmount), Number(d.balance)).toFixed(2));
  }

  return (
    <tr>
      <td className="small">{date(l.transactionDate)}<div className="muted">{dateTime(l.transactionDate).split(', ').pop()}</div></td>
      <td>
        <div>{l.counterpartyName ?? l.description ?? '—'}</div>
        <div className="small muted">
          {l.reference && <>Ref <strong>{l.reference}</strong> · </>}{l.externalRef.startsWith('H') && l.externalRef.length === 32 ? l.account.name : `${l.externalRef} · ${l.account.name}`}
        </div>
      </td>
      <td className="num">
        {money(l.amount, ccy)}
        {l.status === 'PARTIAL' && <div className="small muted">{money(l.unallocatedAmount, ccy)} left</div>}
      </td>
      <td><span className={`badge ${l.status}`}>{LINE_LABEL[l.status]}</span>
        {l.ignoredReason && <div className="small muted">{l.ignoredReason}</div>}</td>
      <td>
        {l.allocations.map((a) => (
          <div key={a.id} className="small">
            → <Link href={`/invoices/${a.invoiceId}`}>{a.invoice.number}</Link> {money(a.amount, ccy)}
            <span className="muted"> · {a.method === 'AUTO' ? 'auto' : 'manual'}</span>{' '}
            <button className="link-btn small" disabled={busy} onClick={() => onUnallocate(a.id)}>undo</button>
          </div>
        ))}

        {open && l.suggestions.map((s) => (
          <div key={s.invoiceId} className="suggestion">
            <div className="small">
              <strong><Link href={`/invoices/${s.invoiceId}`}>{s.number}</Link></strong> — {money(s.amount, ccy)}
              <div className="muted">{s.reasons.join(' · ')}</div>
            </div>
            <button className="btn small" disabled={busy} onClick={() => onAllocate(l.id, s.invoiceId, s.amount, 'SUGGESTION')}>Apply</button>
          </div>
        ))}

        {open && !manual && !ignoring && (
          <div className="actions" style={{ marginTop: 6 }}>
            {l.suggestions.length === 0 && <span className="small muted">No confident match.</span>}
            <button className="btn secondary small" disabled={busy} onClick={() => setManual(true)}>Choose invoice…</button>
            {l.status === 'UNMATCHED' && <button className="btn secondary small" disabled={busy} onClick={() => setIgnoring(true)}>Not a customer payment</button>}
          </div>
        )}

        {open && ignoring && (
          <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) onIgnore(l.id, reason.trim()); }}>
            <input autoFocus required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why? e.g. owner top-up" aria-label="Reason" />
            <button className="btn small" disabled={busy}>Mark as not a payment</button>
            <button className="btn secondary small" type="button" onClick={() => setIgnoring(false)}>Cancel</button>
          </form>
        )}

        {open && manual && (
          <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (docId && amount) onAllocate(l.id, docId, amount, 'MANUAL'); }}>
            <select value={docId} onChange={(e) => pickDoc(e.target.value)} required>
              <option value="">Open invoice…</option>
              {openDocs.filter((d) => d.currency === ccy).map((d) => (
                <option key={d.id} value={d.id}>{d.number} · {d.customerName} · owes {money(d.balance, d.currency)}</option>
              ))}
            </select>
            <input style={{ width: 110 }} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" inputMode="decimal" required />
            <button className="btn small" disabled={busy}>Apply</button>
            <button className="btn secondary small" type="button" onClick={() => setManual(false)}>Cancel</button>
          </form>
        )}

        {l.status === 'IGNORED' && <button className="btn secondary small" disabled={busy} onClick={() => onUnignore(l.id)}>Un-ignore</button>}
      </td>
    </tr>
  );
}
