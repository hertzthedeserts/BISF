import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';

// Requires: migrations applied AND `pnpm db:seed` run. test/setup-env.ts disables rate limits.

type Tenant = { auth: Record<string, string>; locationId: string };
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

describe('County permits (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    await app.init();
  });
  afterAll(async () => app.close());

  async function tenant(label: string): Promise<Tenant> {
    const email = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const password = 'SuperSecret123!';
    const s = await http().post('/api/v1/auth/signup').send({ tenantName: `${label} ${Date.now()}`, email, password, fullName: label });
    const l = await http().post('/api/v1/auth/login').send({ tenantSlug: s.body.tenantSlug, email, password });
    const auth = { Authorization: `Bearer ${l.body.accessToken}` };
    const loc = await http().post('/api/v1/permits/locations').set(auth).send({ name: 'Head office', county: 'nairobi city', town: 'Westlands' });
    expect(loc.status).toBe(201);
    return { auth, locationId: loc.body.id };
  }

  const permit = (t: Tenant, over: Record<string, unknown> = {}) => http().post('/api/v1/permits').set(t.auth).send({
    locationId: t.locationId, kind: 'SINGLE_BUSINESS_PERMIT', name: 'Single Business Permit', issuingAuthority: 'Nairobi City County', ...over,
  });

  it('normalises counties and rejects places that are not counties', async () => {
    const t = await tenant('county');
    const locs = (await http().get('/api/v1/permits/locations').set(t.auth)).body;
    expect(locs[0].county).toBe('Nairobi');
    const bad = await http().post('/api/v1/permits/locations').set(t.auth).send({ name: 'Moon base', county: 'Atlantis' });
    expect(bad.status).toBe(400);
    expect((await http().get('/api/v1/permits/counties').set(t.auth)).body).toHaveLength(47);
  });

  it('derives status from dates: active, expiring, expired, pending', async () => {
    const t = await tenant('status');
    const active = await permit(t, { name: 'A', validFrom: iso(-30), validUntil: iso(200), permitNumber: 'SBP/1', feePaid: '15000', feePaidOn: iso(-30) });
    const expiring = await permit(t, { name: 'B', kind: 'FIRE_SAFETY', validUntil: iso(10) });
    const expired = await permit(t, { name: 'C', kind: 'PUBLIC_HEALTH', validUntil: iso(-3) });
    const pending = await permit(t, { name: 'D', kind: 'SIGNAGE_ADVERTISING' });
    expect([active.body.status, expiring.body.status, expired.body.status, pending.body.status]).toEqual(['ACTIVE', 'EXPIRING', 'EXPIRED', 'PENDING']);
    expect(expiring.body.daysUntilExpiry).toBe(10);

    const s = (await http().get('/api/v1/permits/summary').set(t.auth)).body;
    expect(s.counts).toMatchObject({ ACTIVE: 1, EXPIRING: 1, EXPIRED: 1, PENDING: 1 });
    expect(s.needsAction.map((p: any) => p.name).sort()).toEqual(['B', 'C', 'D']);

    const onlyExpired = (await http().get('/api/v1/permits?status=EXPIRED').set(t.auth)).body;
    expect(onlyExpired.map((p: any) => p.name)).toEqual(['C']);
  });

  it('validates input: dates in order, known kinds, money format', async () => {
    const t = await tenant('validate');
    expect((await permit(t, { validFrom: iso(10), validUntil: iso(1) })).status).toBe(400);
    expect((await permit(t, { kind: 'PARKING' })).status).toBe(400);
    expect((await permit(t, { feePaid: '12.345' })).status).toBe(400);
  });

  it('renewal links the new permit and marks the old one RENEWED, once only', async () => {
    const t = await tenant('renew');
    const old = await permit(t, { validUntil: iso(5), name: 'SBP 2026' });
    const renewed = await http().post(`/api/v1/permits/${old.body.id}/renew`).set(t.auth)
      .send({ name: 'SBP 2027', validFrom: iso(6), validUntil: iso(371), feePaid: '15500.00', feePaidOn: iso(0) });
    expect(renewed.status).toBe(201);
    expect(renewed.body).toMatchObject({ status: 'ACTIVE', kind: 'SINGLE_BUSINESS_PERMIT', issuingAuthority: 'Nairobi City County' });
    expect(renewed.body.replacesPermit.id).toBe(old.body.id);
    expect((await http().get(`/api/v1/permits/${old.body.id}`).set(t.auth)).body.status).toBe('RENEWED');
    expect((await http().post(`/api/v1/permits/${old.body.id}/renew`).set(t.auth).send({})).status).toBe(409);
  });

  it('edits are recorded in the audit trail fields and re-validated', async () => {
    const t = await tenant('edit');
    const p = await permit(t, { validFrom: iso(0), validUntil: iso(100) });
    const ok = await http().patch(`/api/v1/permits/${p.body.id}`).set(t.auth).send({ permitNumber: 'SBP/2026/77', validUntil: iso(5) });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ permitNumber: 'SBP/2026/77', status: 'EXPIRING' });
    expect((await http().patch(`/api/v1/permits/${p.body.id}`).set(t.auth).send({ validUntil: iso(-10) })).status).toBe(400); // before validFrom
  });

  it('accepts PDF/PNG/JPEG scans by content, refuses anything else, and serves them safely', async () => {
    const t = await tenant('docs');
    const p = await permit(t, { validUntil: iso(100) });
    const up = await http().post(`/api/v1/permits/${p.body.id}/documents`).set(t.auth).attach('file', PDF, '../../permit.pdf');
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ fileName: 'permit.pdf', mimeType: 'application/pdf' });
    expect(up.body).not.toHaveProperty('data');

    const html = await http().post(`/api/v1/permits/${p.body.id}/documents`).set(t.auth)
      .attach('file', Buffer.from('<html><script>alert(1)</script>'), { filename: 'scan.pdf', contentType: 'application/pdf' });
    expect(html.status).toBe(400);

    const dl = await http().get(`/api/v1/permits/${p.body.id}/documents/${up.body.id}`).set(t.auth).buffer(true);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toContain('application/pdf');
    expect(dl.headers['content-disposition']).toContain('attachment');
    expect(dl.headers['x-content-type-options']).toBe('nosniff');

    const detail = (await http().get(`/api/v1/permits/${p.body.id}`).set(t.auth)).body;
    expect(detail.documents).toHaveLength(1);
    expect(detail.documents[0]).not.toHaveProperty('data');

    expect((await http().delete(`/api/v1/permits/${p.body.id}/documents/${up.body.id}`).set(t.auth)).status).toBe(200);
    expect((await http().get(`/api/v1/permits/${p.body.id}`).set(t.auth)).body.documents).toEqual([]);
  });

  describe('tenant isolation', () => {
    it("tenant B cannot see, edit, renew or download tenant A's permits, or use A's locations", async () => {
      const a = await tenant('iso-a');
      const b = await tenant('iso-b');
      const p = await permit(a, { validUntil: iso(100) });
      const doc = await http().post(`/api/v1/permits/${p.body.id}/documents`).set(a.auth).attach('file', PDF, 'a.pdf');

      expect((await http().get(`/api/v1/permits/${p.body.id}`).set(b.auth)).status).toBe(404);
      expect((await http().patch(`/api/v1/permits/${p.body.id}`).set(b.auth).send({ notes: 'x' })).status).toBe(404);
      expect((await http().post(`/api/v1/permits/${p.body.id}/renew`).set(b.auth).send({})).status).toBe(404);
      expect((await http().get(`/api/v1/permits/${p.body.id}/documents/${doc.body.id}`).set(b.auth)).status).toBe(404);
      expect((await http().delete(`/api/v1/permits/${p.body.id}/documents/${doc.body.id}`).set(b.auth)).status).toBe(404);
      expect((await http().post(`/api/v1/permits/${p.body.id}/documents`).set(b.auth).attach('file', PDF, 'b.pdf')).status).toBe(404);
      expect((await http().patch(`/api/v1/permits/locations/${a.locationId}`).set(b.auth).send({ name: 'Mine' })).status).toBe(404);
      // B can't file a permit under A's location
      expect((await permit({ auth: b.auth, locationId: a.locationId })).status).toBe(404);

      expect((await http().get('/api/v1/permits').set(b.auth)).body).toEqual([]);
      expect((await http().get('/api/v1/permits/locations').set(b.auth)).body.map((l: any) => l.id)).toEqual([b.locationId]);
    });
  });
});
