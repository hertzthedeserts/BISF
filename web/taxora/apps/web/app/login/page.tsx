'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiFetch, API_URL } from '../../lib/api';

export default function LoginPage() {
  const [form, setForm] = useState({ tenantSlug: '', email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Signup redirects here with ?slug=…; a failed SSO attempt comes back with ?ssoError=…&tenant=…
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const slug = q.get('slug') ?? q.get('tenant');
    if (slug) setForm((f) => ({ ...f, tenantSlug: slug }));
    if (q.get('ssoError')) setError(q.get('ssoError'));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { accessToken, refreshToken } = await apiFetch('/auth/login', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      sessionStorage.setItem('accessToken', accessToken);
      if (refreshToken) sessionStorage.setItem('refreshToken', refreshToken);
      window.location.href = '/dashboard';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  function sso() {
    const slug = form.tenantSlug.trim();
    if (!slug) return setError('Enter your business slug first, then choose “Sign in with SSO”.');
    window.location.href = `${API_URL}/auth/sso/${encodeURIComponent(slug)}/start`;
  }

  return (
    <main className="auth">
      <div className="card">
        <h1>Log in</h1>
        <p className="muted small" style={{ marginTop: 0 }}>Use your business slug, email and password.</p>
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="slug">Business slug</label>
            <input id="slug" placeholder="e.g. acme-traders-ltd" value={form.tenantSlug}
              onChange={(e) => setForm({ ...form, tenantSlug: e.target.value })} required />
          </div>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input id="password" type="password" value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })} required />
          </div>
          {error && <div className="alert error">{error}</div>}
          <button className="btn" type="submit" disabled={loading}>{loading ? 'Logging in…' : 'Log in'}</button>
          <button className="btn secondary" type="button" onClick={sso}>Sign in with SSO</button>
        </form>
      </div>
      <p className="muted small" style={{ textAlign: 'center' }}>
        New here? <Link href="/signup">Create a business account</Link>
      </p>
    </main>
  );
}
