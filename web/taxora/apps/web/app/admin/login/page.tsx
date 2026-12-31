'use client';
import { useState } from 'react';
import { adminFetch } from '../../../lib/api';

export default function AdminLoginPage() {
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setLoading(true);
    try {
      const r = await adminFetch('/auth/login', { method: 'POST', body: JSON.stringify(form) });
      sessionStorage.setItem('platformToken', r.accessToken);
      window.location.href = '/admin';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth">
      <div className="card">
        <h1>Platform admin</h1>
        <p className="muted small" style={{ marginTop: 0 }}>For Taxora staff only. Business users log in <a href="/login">here</a>.</p>
        <form onSubmit={submit}>
          <div className="field"><label htmlFor="ae">Email</label><input id="ae" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div className="field"><label htmlFor="ap">Password</label><input id="ap" type="password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
          {error && <div className="alert error">{error}</div>}
          <button className="btn" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </div>
    </main>
  );
}
