import { canonicalCounty, daysUntil, detectFileType, KENYAN_COUNTIES, permitStatus, safeFileName } from './permits-domain';

describe('counties', () => {
  it('has all 47, no duplicates', () => {
    expect(KENYAN_COUNTIES).toHaveLength(47);
    expect(new Set(KENYAN_COUNTIES).size).toBe(47);
  });
  it.each([['nairobi city', 'Nairobi'], ['Taita Taveta', 'Taita-Taveta'], ['MURANGA', "Murang'a"], ['Homa Bay County', 'Homa Bay']])(
    '%s -> %s', (raw, out) => expect(canonicalCounty(raw)).toBe(out));
  it('rejects non-counties', () => expect(canonicalCounty('Atlantis')).toBeNull());
});

describe('permitStatus', () => {
  const now = new Date('2026-11-08T12:00:00Z');
  const p = (validUntil: string | null, renewed = false, renewalLeadDays = 30) =>
    permitStatus({ validUntil: validUntil ? new Date(validUntil) : null, renewalLeadDays, renewed }, now);

  it('PENDING without an expiry date', () => expect(p(null)).toBe('PENDING'));
  it('ACTIVE when far from expiry', () => expect(p('2026-12-31')).toBe('ACTIVE'));
  it('EXPIRING inside the warning window', () => expect(p('2026-11-30')).toBe('EXPIRING'));
  it('respects a custom warning window', () => expect(p('2026-11-30', false, 7)).toBe('ACTIVE'));
  it('still valid on its expiry day, EXPIRED the day after', () => {
    expect(p('2026-11-08')).toBe('EXPIRING');
    expect(p('2026-11-07')).toBe('EXPIRED');
  });
  it('RENEWED wins over dates', () => expect(p('2026-01-01', true)).toBe('RENEWED'));

  it('counts days left', () => {
    expect(daysUntil(new Date('2026-11-08'), now)).toBe(0);
    expect(daysUntil(new Date('2026-11-18'), now)).toBe(10);
    expect(daysUntil(null, now)).toBeNull();
  });
});

describe('detectFileType', () => {
  it('recognises PDF, PNG and JPEG by content', () => {
    expect(detectFileType(Buffer.from('%PDF-1.7\n...'))).toBe('application/pdf');
    expect(detectFileType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(detectFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
  });
  it('rejects anything else, whatever it is called', () => {
    expect(detectFileType(Buffer.from('<html><script>'))).toBeNull();
    expect(detectFileType(Buffer.from('MZ\x90\x00'))).toBeNull();
    expect(detectFileType(Buffer.alloc(0))).toBeNull();
  });
});

describe('safeFileName', () => {
  it('strips paths and unsafe characters', () => {
    expect(safeFileName('..\\..\\evil".pdf')).toBe('evil_.pdf');
    expect(safeFileName('C:/scans/permit 2026 (1).pdf')).toBe('permit 2026 (1).pdf');
    expect(safeFileName('...')).toBe('file');
  });
});
