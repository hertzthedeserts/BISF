'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch } from '../../lib/api';

export default function SignupPage() {
  const [form, setForm] = useState({ tenantName: '', fullName: '', email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [slug, setSlug] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch('/auth/signup', { method: 'POST', body: JSON.stringify(form) });
      setSlug(res.tenantSlug);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signup failed');
    } finally {
      setLoading(false);
    }
  }

  if (slug) {
    return (
      <main className="auth">
        <div className="card">
          <h1>Account created</h1>
          <p>Your business slug is:</p>
          <p style={{ fontSize: 22, fontWeight: 700, margin: '8px 0 16px' }}><code>{slug}</code></p>
          <p className="muted small">You'll need it every time you log in, so keep a note of it.</p>
          <div className="actions">
            <Link className="btn" href={`/login?slug=${encodeURIComponent(slug)}`}>Continue to log in</Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="auth">
      <div className="card">
        <h1>Create your business account</h1>
        <form onSubmit={handleSubmit} style={{ marginTop: 12 }}>
          <div className="field">
            <label htmlFor="biz">Business name</label>
            <input id="biz" value={form.tenantName}
              onChange={(e) => setForm({ ...form, tenantName: e.target.value })} required />
          </div>
          <div className="field">
            <label htmlFor="name">Your full name</label>
            <input id="name" value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
          </div>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </div>
          <div className="field">
            <label htmlFor="pw">Password</label>
            <input id="pw" type="password" placeholder="At least 12 characters" value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={12} />
          </div>
          {error && <div className="alert error">{error}</div>}
          <button className="btn" type="submit" disabled={loading}>{loading ? 'Creating…' : 'Create account'}</button>
        </form>
      </div>
      <p className="muted small" style={{ textAlign: 'center' }}>
        Already have an account? <Link href="/login">Log in</Link>
      </p>
    </main>
  );
}
