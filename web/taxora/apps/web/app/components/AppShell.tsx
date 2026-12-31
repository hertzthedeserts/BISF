'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch, BillingOverview, clearSession, getToken, money } from '../../lib/api';

const NAV = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/invoices', label: 'Invoices' },
  { href: '/customers', label: 'Customers' },
  { href: '/products', label: 'Products' },
  { href: '/payments', label: 'Payments' },
  { href: '/permits', label: 'Permits' },
  { href: '/etims', label: 'KRA eTIMS' },
  { href: '/billing', label: 'Billing' },
  { href: '/settings/integrations', label: 'Integrations' },
];

/** One-line subscription warning shown on every page (only to people allowed to see billing). */
function BillingBanner() {
  const [b, setB] = useState<BillingOverview | null>(null);
  useEffect(() => { apiFetch('/billing').then(setB).catch(() => {}); }, []);
  if (!b) return null;
  const s = b.subscription;
  let text: string | null = null;
  let tone = 'info';
  if (b.restricted) {
    tone = 'error';
    text = s.status === 'CANCELLED'
      ? 'Your subscription has ended. You can still view everything, but new invoices and records are paused.'
      : `Payment overdue: you can still view everything, but new invoices are paused until ${money(b.amountDue)} is paid.`;
  } else if (s.status === 'PAST_DUE') {
    text = `Payment of ${money(b.amountDue)} is overdue. Please pay soon to avoid interruptions.`;
  } else if (s.status === 'TRIALING' && (b.trialDaysLeft ?? 99) <= 3) {
    text = `Your free trial ends in ${b.trialDaysLeft} day${b.trialDaysLeft === 1 ? '' : 's'}.`;
  } else if (s.cancelAtPeriodEnd) {
    text = 'Your subscription is set to end at the close of this period.';
  }
  if (!text) return null;
  return <div className={`alert ${tone}`}>{text} <Link href="/billing">Go to Billing →</Link></div>;
}

/** Signed-in layout: redirects to /login without a token, shows the sidebar. */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [tenant, setTenant] = useState<{ name: string; slug: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      window.location.href = '/login';
      return;
    }
    setReady(true);
    apiFetch('/tenants/me').then(setTenant).catch(() => {});
  }, []);

  async function logout() {
    const refreshToken = sessionStorage.getItem('refreshToken');
    try {
      if (refreshToken) await apiFetch('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) });
    } catch {
      // Logging out locally is what matters; ignore server errors.
    }
    clearSession();
    window.location.href = '/login';
  }

  if (!ready) return <main className="content">Loading…</main>;

  const current = NAV.find((n) => pathname === n.href || pathname.startsWith(n.href + '/'));

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">Taxora</div>
        {/* Phone only (CSS): the menu folds behind this button. */}
        <button className="menu-toggle btn secondary small" aria-expanded={menuOpen} aria-controls="main-nav" onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? 'Close' : `Menu${current ? ` · ${current.label}` : ''}`}
        </button>
        <div className="tenant-name">{tenant ? `${tenant.name} · ${tenant.slug}` : ' '}</div>
        <nav id="main-nav" className={`nav-links${menuOpen ? ' open' : ''}`}>
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} onClick={() => setMenuOpen(false)}
              className={`nav-link${n === current ? ' active' : ''}`}>
              {n.label}
            </Link>
          ))}
          <button className="nav-link link-btn logout-sm" style={{ textAlign: 'left', color: 'var(--muted)' }} onClick={logout}>
            Log out
          </button>
        </nav>
        <div className="spacer" />
        <button className="nav-link link-btn logout-lg" style={{ textAlign: 'left', color: 'var(--muted)' }} onClick={logout}>
          Log out
        </button>
      </aside>
      <main className="content"><BillingBanner />{children}</main>
    </div>
  );
}
