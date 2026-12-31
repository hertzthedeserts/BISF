'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  apiFetch, date, dateTime, DOC_LABEL, ETIMS_LABEL, EtimsSubmission, Invoice, money, openAuthedFile, PAYMENT_LABEL, Product, TAX_LABEL,
} from '../../../../lib/api';
import LineEditor, { blankLine, DraftLine, toApiLines, validateLines } from '../../../components/LineEditor';

type NoteKind = 'credit-notes' | 'debit-notes';

export default function InvoiceDetailPage({ params }: { params: { id: string } }) {
  const [doc, setDoc] = useState<Invoice | null>(null);
  const [original, setOriginal] = useState<Invoice | null>(null);
  const [related, setRelated] = useState<Invoice[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [noteKind, setNoteKind] = useState<NoteKind | null>(null);
  const [noteLines, setNoteLines] = useState<DraftLine[]>([blankLine()]);
  const [noteReason, setNoteReason] = useState('');
  const [confirmIssue, setConfirmIssue] = useState(false);

  async function load() {
    try {
      const d: Invoice = await apiFetch(`/invoices/${params.id}`);
      setDoc(d);
      if (d.originalInvoiceId) apiFetch(`/invoices/${d.originalInvoiceId}`).then(setOriginal).catch(() => {});
      if (d.type === 'INVOICE') {
        // The list endpoint has no "originalInvoiceId" filter, so filter the latest notes client-side.
        const [cn, dn] = await Promise.all([
          apiFetch('/invoices?type=CREDIT_NOTE&limit=100'), apiFetch('/invoices?type=DEBIT_NOTE&limit=100'),
        ]);
        setRelated([...cn, ...dn].filter((n: Invoice) => n.originalInvoiceId === d.id));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load document');
    }
  }

  useEffect(() => {
    load();
    apiFetch('/products').then(setProducts).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  async function issue() {
    if (!doc) return;
    setConfirmIssue(false);
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/invoices/${doc.id}/issue`, { method: 'POST' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not issue');
    } finally {
      setBusy(false);
    }
  }

  async function retryEtims() {
    if (!doc) return;
    setBusy(true);
    setError(null);
    try {
      const s: EtimsSubmission = await apiFetch(`/etims/submissions/${doc.id}/retry`, { method: 'POST' });
      await load();
      if (s.status !== 'SUBMITTED') setError(`eTIMS: ${s.lastError ?? s.status.toLowerCase()}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Retry failed');
    } finally {
      setBusy(false);
    }
  }

  async function pdf() {
    setError(null);
    try { await openAuthedFile(`/invoices/${params.id}/pdf`); } catch (e) { setError(e instanceof Error ? e.message : 'PDF failed'); }
  }

  function startNote(kind: NoteKind) {
    setNoteKind(kind);
    setNoteReason('');
    setError(null);
    // Pre-fill a credit note with the invoice's own lines so a full or partial reversal is quick to edit.
    setNoteLines(kind === 'credit-notes' && doc?.lines?.length
      ? doc.lines.map((l) => ({
          productId: l.productId ?? '', description: l.description, quantity: String(Number(l.quantity)),
          unitPrice: Number(l.unitPrice).toFixed(2), discount: Number(l.discount) ? Number(l.discount).toFixed(2) : '',
          taxCategory: l.taxCategory,
        }))
      : [blankLine()]);
  }

  async function submitNote(e: React.FormEvent) {
    e.preventDefault();
    if (!doc || !noteKind) return;
    const lineError = validateLines(noteLines);
    if (lineError) return setError(lineError);
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { lines: toApiLines(noteLines) };
      if (noteReason.trim()) body.notes = noteReason.trim();
      const note = await apiFetch(`/invoices/${doc.id}/${noteKind}`, { method: 'POST', body: JSON.stringify(body) });
      window.location.href = `/invoices/${note.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create note');
      setBusy(false);
    }
  }

  if (!doc) return error ? <div className="alert error">{error}</div> : <p>Loading…</p>;

  const label = DOC_LABEL[doc.type];
  const c = doc.customer;

  return (
    <>
      <p className="small" style={{ marginTop: 0 }}><Link href="/invoices">← All invoices</Link></p>
      <div className="page-head">
        <div>
          <h1>{label} {doc.number ?? <span className="muted">(draft)</span>}</h1>
          <div className="actions" style={{ marginTop: 6 }}>
            <span className={`badge ${doc.status}`}>{doc.status}</span>
            <span className="muted small">Issue date {date(doc.issueDate)}</span>
            {doc.issuedAt && <span className="muted small">· Issued {date(doc.issuedAt)}</span>}
            {doc.status === 'ISSUED' && <span className={`badge ${doc.etimsStatus}`}>eTIMS: {ETIMS_LABEL[doc.etimsStatus]}</span>}
            {doc.paymentStatus && <span className={`badge ${doc.paymentStatus}`}>{PAYMENT_LABEL[doc.paymentStatus]}</span>}
          </div>
        </div>
        <div className="actions" style={{ marginTop: 0 }}>
          {doc.status === 'DRAFT' && !confirmIssue && <button className="btn" onClick={() => setConfirmIssue(true)} disabled={busy}>Issue {label.toLowerCase()}</button>}
          <button className="btn secondary" onClick={pdf}>Download PDF</button>
          {doc.type === 'INVOICE' && doc.status === 'ISSUED' && !noteKind && (
            <>
              <button className="btn secondary" onClick={() => startNote('credit-notes')}>Credit note</button>
              <button className="btn secondary" onClick={() => startNote('debit-notes')}>Debit note</button>
            </>
          )}
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}
      {doc.status === 'DRAFT' && confirmIssue && (
        <div className="alert info">
          <strong>Issue this {label.toLowerCase()}?</strong> It gets a number, is sent to KRA eTIMS if set up, and can no longer be changed.
          <div className="actions" style={{ marginTop: 8 }}>
            <button className="btn small" onClick={issue} disabled={busy}>Yes, issue it</button>
            <button className="btn secondary small" onClick={() => setConfirmIssue(false)}>Cancel</button>
          </div>
        </div>
      )}
      {doc.status === 'DRAFT' && (
        <div className="alert info">This is a draft. It has no number yet and isn't a valid tax document until you issue it.</div>
      )}
      {doc.status === 'ISSUED' && <EtimsCard doc={doc} busy={busy} onRetry={retryEtims} />}
      {original && (
        <div className="alert info">
          Adjusts invoice <Link href={`/invoices/${original.id}`}>{original.number}</Link> (total {money(original.total, original.currency)}).
        </div>
      )}

      {noteKind && (
        <form className="card" onSubmit={submitNote}>
          <h2>New {noteKind === 'credit-notes' ? 'credit note' : 'debit note'} against {doc.number}</h2>
          <p className="muted small" style={{ marginTop: -6 }}>
            {noteKind === 'credit-notes'
              ? 'Reduces what the customer owes (returns, overcharges). Pre-filled with the invoice lines; edit quantities to credit part of it. It can\'t exceed the invoice total.'
              : 'Increases what the customer owes (undercharges, extra items).'}
          </p>
          <div className="field" style={{ marginBottom: 14 }}>
            <label>Reason</label>
            <input value={noteReason} onChange={(e) => setNoteReason(e.target.value)} placeholder="e.g. 2 bags returned damaged" />
          </div>
          <LineEditor lines={noteLines} onChange={setNoteLines} products={products} currency={doc.currency} />
          <div className="actions">
            <button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save draft note'}</button>
            <button className="btn secondary" type="button" onClick={() => setNoteKind(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="card">
        <div className="form-grid">
          <div>
            <div className="muted small">Bill to</div>
            <strong>{c?.name}</strong>
            {c?.kraPin && <div className="small">KRA PIN: {c.kraPin}</div>}
            {c?.address && <div className="small">{c.address}</div>}
            {c?.email && <div className="small">{c.email}</div>}
            {c?.phone && <div className="small">{c.phone}</div>}
          </div>
          {doc.notes && <div><div className="muted small">Notes</div><div style={{ whiteSpace: 'pre-wrap' }}>{doc.notes}</div></div>}
        </div>
      </div>

      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Item</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Discount</th><th>VAT</th><th className="num">Net</th><th className="num">VAT amount</th><th className="num">Total</th></tr>
            </thead>
            <tbody>
              {doc.lines?.map((l) => (
                <tr key={l.id}>
                  <td>{l.description}<div className="explain">{l.explanation.replace(/\s*\[rule [^\]]+\]$/, '')}</div></td>
                  <td className="num">{Number(l.quantity)}</td>
                  <td className="num">{money(l.unitPrice, doc.currency)}</td>
                  <td className="num">{Number(l.discount) ? money(l.discount, doc.currency) : '—'}</td>
                  <td>{TAX_LABEL[l.taxCategory]}</td>
                  <td className="num">{money(l.netAmount, doc.currency)}</td>
                  <td className="num">{money(l.taxAmount, doc.currency)}</td>
                  <td className="num">{money(l.grossAmount, doc.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ padding: 20 }}>
          <div className="totals">
            {/* The API's subtotal is already net of discounts. */}
            {Number(doc.discountTotal) > 0 && (
              <>
                <div><span>Before discounts</span><span>{money(Number(doc.subtotal) + Number(doc.discountTotal), doc.currency)}</span></div>
                <div><span>Discounts</span><span>−{money(doc.discountTotal, doc.currency)}</span></div>
              </>
            )}
            <div><span>Subtotal (excl. VAT)</span><span>{money(doc.subtotal, doc.currency)}</span></div>
            <div><span>VAT</span><span>{money(doc.taxTotal, doc.currency)}</span></div>
            <div className="grand"><span>Total</span><span>{money(doc.total, doc.currency)}</span></div>
            {doc.paymentStatus && (
              <>
                {Number(doc.creditedAmount) > 0 && <div><span>Credited</span><span>−{money(doc.creditedAmount!, doc.currency)}</span></div>}
                <div><span>Paid</span><span>−{money(doc.amountPaid!, doc.currency)}</span></div>
                <div className="grand">
                  <span>{Number(doc.balance) < 0 ? 'In credit' : 'Balance due'}</span>
                  <span>{money(Math.abs(Number(doc.balance)), doc.currency)}</span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {doc.paymentStatus && (
        <div className="card" style={{ padding: 0 }}>
          <div style={{ padding: '16px 20px 0' }} className="page-head">
            <h2 style={{ margin: 0 }}>Payments</h2>
            <Link className="small" href="/payments">Match payments →</Link>
          </div>
          {doc.payments?.length ? (
            <table>
              <thead><tr><th>Received</th><th>From</th><th>Via</th><th>How</th><th className="num">Applied</th></tr></thead>
              <tbody>
                {doc.payments.map((p) => (
                  <tr key={p.id}>
                    <td>{date(p.line.transactionDate)}</td>
                    <td>{p.line.counterpartyName ?? '—'}</td>
                    <td className="small">{p.line.account.name}<div className="muted">{p.line.externalRef.length === 32 && p.line.externalRef.startsWith('H') ? '' : p.line.externalRef}</div></td>
                    <td className="small">{p.method === 'AUTO' ? 'Automatic' : 'Manual'}{p.note && <div className="muted">{p.note}</div>}</td>
                    <td className="num">{money(p.amount, doc.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="empty">No payments received yet.</div>}
        </div>
      )}

      {doc.type === 'INVOICE' && related.length > 0 && (
        <div className="card" style={{ padding: 0 }}>
          <div style={{ padding: '16px 20px 0' }}><h2>Credit & debit notes</h2></div>
          <table>
            <thead><tr><th>Number</th><th>Type</th><th>Status</th><th className="num">Total</th></tr></thead>
            <tbody>
              {related.map((n) => (
                <tr key={n.id} className="clickable" onClick={() => (window.location.href = `/invoices/${n.id}`)}>
                  <td><Link href={`/invoices/${n.id}`}>{n.number ?? 'Draft'}</Link></td>
                  <td>{DOC_LABEL[n.type]}</td>
                  <td><span className={`badge ${n.status}`}>{n.status}</span></td>
                  <td className="num">{money(n.total, n.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** "20261108153012" -> "8 Nov 2026, 15:30". Anything else is shown as-is. */
function sdcTime(v: string | null) {
  const m = v?.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  return m ? dateTime(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+03:00`) : v ?? '';
}

function EtimsCard({ doc, busy, onRetry }: { doc: Invoice; busy: boolean; onRetry: () => void }) {
  const s = doc.etimsSubmission;

  if (!s) {
    return (
      <div className="alert info">
        Not sent to KRA eTIMS: it was issued while no eTIMS device was active.{' '}
        <Link href="/etims">Set up eTIMS</Link> so future documents are submitted.
      </div>
    );
  }

  if (s.status === 'PENDING') {
    return (
      <div className="alert info">
        <strong>Waiting for KRA eTIMS.</strong> {s.lastError ?? 'Queued for submission.'}
        {s.attempts > 0 && <> Attempt {s.attempts}; it retries automatically, next at {dateTime(s.nextAttemptAt)}.</>}
      </div>
    );
  }

  if (s.status === 'FAILED') {
    return (
      <div className="alert error">
        <strong>KRA eTIMS did not accept this document.</strong> {s.lastError}
        <div className="actions" style={{ marginTop: 8 }}>
          <button className="btn small" onClick={onRetry} disabled={busy}>Retry now</button>
          <Link className="small" href="/etims">View eTIMS queue</Link>
        </div>
      </div>
    );
  }

  const simulated = s.mode === 'SIMULATOR';
  return (
    <div className="card">
      <div className="page-head" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>KRA eTIMS receipt</h2>
        {simulated && <span className="badge sim">Simulated — not valid for tax purposes</span>}
      </div>
      <div className="etims-receipt">
        <dl className="kv">
          <dt>CU invoice no.</dt><dd>{s.cuInvoiceNo}</dd>
          <dt>Control unit ID</dt><dd>{s.sdcId}</dd>
          <dt>Receipt signature</dt><dd>{s.receiptSignature}</dd>
          <dt>Internal data</dt><dd>{s.internalData}</dd>
          <dt>CU date &amp; time</dt><dd>{sdcTime(s.sdcDateTime)}</dd>
          <dt>eTIMS invoice no.</dt><dd>{s.traderInvoiceNo}</dd>
        </dl>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>The QR code is printed on the PDF.</p>
    </div>
  );
}
