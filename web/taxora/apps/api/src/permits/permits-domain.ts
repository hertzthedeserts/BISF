// Pure rules for the permits module (unit tested in permits-domain.spec.ts).

/** Kenya's 47 counties (First Schedule, Constitution of Kenya 2010), in schedule order. */
export const KENYAN_COUNTIES = [
  'Mombasa', 'Kwale', 'Kilifi', 'Tana River', 'Lamu', 'Taita-Taveta', 'Garissa', 'Wajir', 'Mandera', 'Marsabit',
  'Isiolo', 'Meru', 'Tharaka-Nithi', 'Embu', 'Kitui', 'Machakos', 'Makueni', 'Nyandarua', 'Nyeri', 'Kirinyaga',
  "Murang'a", 'Kiambu', 'Turkana', 'West Pokot', 'Samburu', 'Trans Nzoia', 'Uasin Gishu', 'Elgeyo-Marakwet', 'Nandi',
  'Baringo', 'Laikipia', 'Nakuru', 'Narok', 'Kajiado', 'Kericho', 'Bomet', 'Kakamega', 'Vihiga', 'Bungoma', 'Busia',
  'Siaya', 'Kisumu', 'Homa Bay', 'Migori', 'Kisii', 'Nyamira', 'Nairobi',
] as const;

const COUNTY_KEY = new Map(KENYAN_COUNTIES.map((c) => [c.toLowerCase().replace(/[^a-z]/g, ''), c]));

/** "nairobi city", "Taita Taveta", "MURANGA" -> canonical name, or null if not a county. */
export function canonicalCounty(input: string): string | null {
  const k = input.toLowerCase().replace(/\bcity\b|\bcounty\b/g, '').replace(/[^a-z]/g, '');
  return COUNTY_KEY.get(k) ?? null;
}

export const PERMIT_KINDS = [
  'SINGLE_BUSINESS_PERMIT', 'FIRE_SAFETY', 'PUBLIC_HEALTH', 'FOOD_HYGIENE', 'SIGNAGE_ADVERTISING', 'LIQUOR_LICENCE', 'OTHER',
] as const;
export type PermitKind = (typeof PERMIT_KINDS)[number];

export type PermitStatus = 'PENDING' | 'ACTIVE' | 'EXPIRING' | 'EXPIRED' | 'RENEWED';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Derived, never stored, so it can't go stale:
 * PENDING  applied for, no expiry date yet
 * RENEWED  a newer permit replaces it (whatever its dates)
 * EXPIRED  past its expiry date
 * EXPIRING within renewalLeadDays of expiry
 * ACTIVE   otherwise
 * A permit is valid through the whole of its expiry day.
 */
export function permitStatus(p: { validUntil: Date | null; renewalLeadDays: number; renewed: boolean }, now = new Date()): PermitStatus {
  if (p.renewed) return 'RENEWED';
  if (!p.validUntil) return 'PENDING';
  const endOfDay = p.validUntil.getTime() + DAY - 1;
  if (now.getTime() > endOfDay) return 'EXPIRED';
  if (endOfDay - now.getTime() <= p.renewalLeadDays * DAY) return 'EXPIRING';
  return 'ACTIVE';
}

export function daysUntil(validUntil: Date | null, now = new Date()): number | null {
  if (!validUntil) return null;
  return Math.ceil((validUntil.getTime() + DAY - 1 - now.getTime()) / DAY) - 1;
}

/** File types we accept for permit scans, identified by content, not by name or header. */
export function detectFileType(buf: Buffer): 'application/pdf' | 'image/png' | 'image/jpeg' | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}

/** A safe Content-Disposition filename: no path parts, quotes or control characters. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const cleaned = base.replace(/[^\w.\- ()]/g, '_').replace(/^\.+/, '').slice(0, 120);
  return cleaned || 'file';
}
