'use client';
import { useEffect, useState } from 'react';

/**
 * The API sends the browser here after a successful SSO sign-in, with the
 * tokens in the URL fragment (#…). Fragments never reach any server or the
 * Referer header; we read them, store them like a password login does, and
 * immediately wipe them from the address bar and history.
 */
export default function SsoCompletePage() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.hash.slice(1));
    const accessToken = p.get('accessToken');
    history.replaceState(null, '', '/sso/complete');
    if (!accessToken) return setError('Sign-in did not complete. Please try again.');
    sessionStorage.setItem('accessToken', accessToken);
    const refreshToken = p.get('refreshToken');
    if (refreshToken) sessionStorage.setItem('refreshToken', refreshToken);
    window.location.replace('/dashboard');
  }, []);

  return (
    <main className="auth">
      <div className="card">
        {error ? <><div className="alert error">{error}</div><a href="/login">Back to login</a></> : <p>Signing you in…</p>}
      </div>
    </main>
  );
}
