'use client';
import { useEffect, useState } from 'react';
import { API_URL, apiFetch, ApiKey, date, dateTime, SsoConfig } from '../../../../lib/api';

// Permissions an integration key may be given (never key, SSO or billing management).
const GRANTABLE: [string, string][] = [
  ['invoices:read', 'Read invoices'], ['invoices:create', 'Create draft invoices'], ['invoices:issue', 'Issue invoices'],
  ['customers:manage', 'Customers'], ['products:manage', 'Products'], ['payments:read', 'Read payments'],
  ['payments:reconcile', 'Import & match payments'], ['etims:read', 'Read eTIMS status'], ['permits:read', 'Read permits'],
];

export default function IntegrationsPage() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [sso, setSso] = useState<SsoConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<ApiKey | null>(null);
  const [newKey, setNewKey] = useState({ name: '', kind: 'API' as 'API' | 'SCIM', permissions: ['invoices:read'], expiresInDays: '' });
  const [form, setForm] = useState({ issuer: '', clientId: '', clientSecret: '', allowedDomains: '', autoProvision: false, defaultRole: 'STAFF', enforced: false, enabled: true });

  async function load() {
    const [k, s] = await Promise.all([apiFetch('/api-keys'), apiFetch('/sso')]);
    setKeys(k); setSso(s);
    if (s.connection) {
      const c = s.connection;
      setForm({ issuer: c.issuer, clientId: c.clientId, clientSecret: '', allowedDomains: c.allowedDomains.join(', '), autoProvision: c.autoProvision, defaultRole: c.defaultRole, enforced: c.enforced, enabled: c.enabled });
    }
  }
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  async function run(fn: () => Promise<string | void>) {
    setBusy(true); setError(null); setNotice(null);
    try { const m = await fn(); if (m) setNotice(m); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); }
    finally { setBusy(false); }
  }

  const createKey = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const body: Record<string, unknown> = { name: newKey.name.trim(), kind: newKey.kind };
      if (newKey.kind === 'API') body.permissions = newKey.permissions;
      if (newKey.expiresInDays) body.expiresInDays = Number(newKey.expiresInDays);
      setFresh(await apiFetch('/api-keys', { method: 'POST', body: JSON.stringify(body) }));
      setNewKey({ name: '', kind: 'API', permissions: ['invoices:read'], expiresInDays: '' });
    });
  };

  const saveSso = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const body: Record<string, unknown> = {
        issuer: form.issuer.trim(), clientId: form.clientId.trim(), autoProvision: form.autoProvision, defaultRole: form.defaultRole,
        enforced: form.enforced, enabled: form.enabled,
        allowedDomains: form.allowedDomains.split(/[\s,]+/).map((d) => d.trim()).filter(Boolean),
      };
      if (form.clientSecret) body.clientSecret = form.clientSecret;
      await apiFetch('/sso', { method: 'PUT', body: JSON.stringify(body) });
      setForm((f) => ({ ...f, clientSecret: '' }));
      return 'Single sign-on saved. Your identity provider was reached and checked.';
    });
  };

  const scimBase = `${API_URL}/scim/v2`;
  const active = keys.filter((k) => !k.revokedAt);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Integrations</h1>
          <p className="muted" style={{ margin: 0 }}>API keys for your systems, user provisioning (SCIM) and single sign-on.</p>
        </div>
      </div>
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      {fresh?.key && (
        <div className="alert success">
          <strong>Copy this {fresh.kind === 'SCIM' ? 'SCIM token' : 'API key'} now — it won’t be shown again.</strong>
          <div className="inline-form">
            <input readOnly value={fresh.key} style={{ flex: 1, minWidth: 260, fontFamily: 'monospace' }} onFocus={(e) => e.target.select()} aria-label="New key" />
            <button className="btn small" onClick={() => navigator.clipboard?.writeText(fresh.key!)}>Copy</button>
            <button className="btn secondary small" onClick={() => setFresh(null)}>Done</button>
          </div>
        </div>
      )}

      <div className="card">
        <h2>API keys &amp; SCIM tokens</h2>
        <form onSubmit={createKey}>
          <div className="inline-form">
            <input required placeholder="Name, e.g. Accounting sync" value={newKey.name} onChange={(e) => setNewKey({ ...newKey, name: e.target.value })} />
            <select value={newKey.kind} onChange={(e) => setNewKey({ ...newKey, kind: e.target.value as 'API' | 'SCIM' })} aria-label="Kind">
              <option value="API">API key</option>
              <option value="SCIM">SCIM token (identity provider)</option>
            </select>
            <select value={newKey.expiresInDays} onChange={(e) => setNewKey({ ...newKey, expiresInDays: e.target.value })} aria-label="Expires">
              <option value="">Never expires</option><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option>
            </select>
            <button className="btn small" disabled={busy}>Create</button>
          </div>
          {newKey.kind === 'API' && (
            <div className="actions" style={{ marginTop: 8 }}>
              {GRANTABLE.map(([p, label]) => (
                <label key={p} className="small" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={newKey.permissions.includes(p)}
                    onChange={(e) => setNewKey({ ...newKey, permissions: e.target.checked ? [...newKey.permissions, p] : newKey.permissions.filter((x) => x !== p) })} />
                  {label}
                </label>
              ))}
            </div>
          )}
          <p className="small muted">
            {newKey.kind === 'API'
              ? 'Use as “Authorization: Bearer ka_live_…”. A key acts as you, limited to the permissions you tick.'
              : <>In your identity provider (Okta, Microsoft Entra ID…), set the SCIM base URL to <code>{scimBase}</code> and paste the token.</>}
          </p>
        </form>

        {keys.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Type</th><th>Key</th><th>Permissions</th><th>Last used</th><th /></tr></thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id} style={k.revokedAt ? { opacity: 0.55 } : undefined}>
                    <td>{k.name}<div className="small muted">Created {date(k.createdAt)}{k.expiresAt && ` · expires ${date(k.expiresAt)}`}</div></td>
                    <td className="small">{k.kind === 'SCIM' ? 'SCIM' : 'API'}</td>
                    <td className="small"><code>{k.prefix}…</code></td>
                    <td className="small">{k.kind === 'SCIM' ? 'User provisioning' : k.permissions.join(', ')}</td>
                    <td className="small">{k.revokedAt ? `Revoked ${date(k.revokedAt)}` : k.lastUsedAt ? dateTime(k.lastUsedAt) : 'Never'}</td>
                    <td>{!k.revokedAt && <button className="btn danger small" disabled={busy} onClick={() => run(async () => { await apiFetch(`/api-keys/${k.id}`, { method: 'DELETE' }); return `${k.name} revoked.`; })}>Revoke</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {active.length === 0 && keys.length === 0 && <p className="muted small" style={{ marginBottom: 0 }}>No keys yet.</p>}
      </div>

      <form className="card" onSubmit={saveSso}>
        <div className="page-head" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Single sign-on (OpenID Connect)</h2>
          {sso?.connection && <span className={`badge ${sso.connection.enabled ? 'SUBMITTED' : 'NOT_SUBMITTED'}`}>{sso.connection.enabled ? 'On' : 'Off'}</span>}
        </div>
        <p className="small muted" style={{ marginTop: 0 }}>
          Register an app in your identity provider with redirect URI <code>{sso?.redirectUri}</code>, then enter its details.
        </p>
        <div className="form-grid">
          <div className="field"><label>Issuer URL</label><input required placeholder="https://login.microsoftonline.com/…/v2.0" value={form.issuer} onChange={(e) => setForm({ ...form, issuer: e.target.value })} /></div>
          <div className="field"><label>Client ID</label><input required value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} /></div>
          <div className="field"><label>Client secret</label>
            <input type="password" placeholder={sso?.connection?.hasClientSecret ? 'Stored — leave blank to keep' : ''} required={!sso?.connection} value={form.clientSecret} onChange={(e) => setForm({ ...form, clientSecret: e.target.value })} autoComplete="new-password" /></div>
          <div className="field"><label>Allowed email domains</label><input placeholder="example.co.ke (blank = any)" value={form.allowedDomains} onChange={(e) => setForm({ ...form, allowedDomains: e.target.value })} /></div>
          <div className="field"><label>New people get role</label>
            <select value={form.defaultRole} onChange={(e) => setForm({ ...form, defaultRole: e.target.value })}><option value="STAFF">Staff</option><option value="ADMIN">Admin</option></select></div>
        </div>
        <div className="actions">
          <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={form.autoProvision} onChange={(e) => setForm({ ...form, autoProvision: e.target.checked })} />Create accounts on first sign-in</label>
          <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={form.enforced} onChange={(e) => setForm({ ...form, enforced: e.target.checked })} />Require SSO (owners keep password sign-in as a backup)</label>
          <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />Enabled</label>
        </div>
        <div className="actions">
          <button className="btn" disabled={busy}>{busy ? 'Checking…' : 'Save'}</button>
          {sso?.connection && <button className="btn danger small" type="button" disabled={busy} onClick={() => run(async () => { await apiFetch('/sso', { method: 'DELETE' }); setForm({ issuer: '', clientId: '', clientSecret: '', allowedDomains: '', autoProvision: false, defaultRole: 'STAFF', enforced: false, enabled: true }); return 'Single sign-on removed.'; })}>Remove SSO</button>}
        </div>
      </form>
    </>
  );
}
