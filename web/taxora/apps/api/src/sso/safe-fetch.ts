import { lookup } from 'dns/promises';
import { isIP } from 'net';

// Tenants type in their identity provider's URL, and the server then fetches
// it — the textbook setup for SSRF (making our server call internal
// services such as cloud metadata at 169.254.169.254). Every URL we fetch
// for SSO goes through here. Pure helpers are unit tested (safe-fetch.spec.ts).

export class UnsafeUrlError extends Error {}

const devLocalAllowed = () => process.env.NODE_ENV !== 'production' && process.env.SSO_ALLOW_LOCALHOST !== 'false';
const isLocalName = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7)); // IPv4-mapped
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9')
    || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

/** Checks scheme and host syntax. https only (http://localhost allowed outside production, for development and tests). */
export function assertUrlShape(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new UnsafeUrlError('Not a valid URL'); }
  if (u.username || u.password) throw new UnsafeUrlError('URLs with credentials are not allowed');
  const local = isLocalName(u.hostname);
  if (u.protocol === 'https:') return u;
  if (u.protocol === 'http:' && local && devLocalAllowed()) return u;
  throw new UnsafeUrlError('The identity provider URL must use https');
}

/** Shape check plus DNS: every address the name resolves to must be public. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  const u = assertUrlShape(raw);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isLocalName(u.hostname) && devLocalAllowed()) return u;
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new UnsafeUrlError(`Could not resolve ${host}`);
  if (addrs.some((a) => isPrivateAddress(a.address))) throw new UnsafeUrlError('The identity provider must be on the public internet');
  return u;
}

/** fetch() for SSO: checked URL, no redirects, 10 s timeout, 1 MB cap, JSON only. */
export async function safeFetchJson(raw: string, init: RequestInit = {}): Promise<any> {
  const u = await assertPublicUrl(raw);
  const res = await fetch(u, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  const text = await res.text();
  if (text.length > 1_000_000) throw new UnsafeUrlError('Response too large');
  let body: any;
  try { body = JSON.parse(text); } catch { throw new UnsafeUrlError(`Expected JSON from ${u.host} (HTTP ${res.status})`); }
  if (!res.ok) {
    const reason = typeof body?.error === 'string' ? `${body.error}${body.error_description ? `: ${body.error_description}` : ''}` : `HTTP ${res.status}`;
    throw new UnsafeUrlError(`${u.host} refused the request (${reason})`);
  }
  return body;
}
