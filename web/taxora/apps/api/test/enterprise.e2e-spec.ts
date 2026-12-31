import { createHash, randomBytes } from 'crypto';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as request from 'supertest';
import * as argon2 from 'argon2';
import { exportJWK, generateKeyPair, KeyLike, SignJWT } from 'jose';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

// Requires: migrations applied AND `pnpm db:seed` run.

type Tenant = { auth: Record<string, string>; slug: string; id: string; email: string; password: string };
const SCIM_JSON = 'application/scim+json';
const USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
const PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';

/** A tiny OpenID Provider: discovery, token endpoint with PKCE check, JWKS. */
class FakeIdp {
  server!: Server;
  issuer = '';
  key!: KeyLike;
  rogueKey!: KeyLike;
  codes = new Map<string, { nonce: string; challenge: string; email: string; verified?: boolean; rogue?: boolean; aud?: string }>();

  async start() {
    const kp = await generateKeyPair('RS256');
    this.key = kp.privateKey;
    this.rogueKey = (await generateKeyPair('RS256')).privateKey;
    const jwk = { ...(await exportJWK(kp.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
    this.server = createServer(async (req, res) => {
      const url = new URL(req.url!, this.issuer);
      const json = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (url.pathname === '/.well-known/openid-configuration') {
        return json(200, { issuer: this.issuer, authorization_endpoint: `${this.issuer}/authorize`, token_endpoint: `${this.issuer}/token`, jwks_uri: `${this.issuer}/jwks` });
      }
      if (url.pathname === '/jwks') return json(200, { keys: [jwk] });
      if (url.pathname === '/token' && req.method === 'POST') {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const p = new URLSearchParams(raw);
        const entry = this.codes.get(p.get('code') ?? '');
        if (!entry || p.get('client_secret') !== 'idp-client-secret') return json(400, { error: 'invalid_grant' });
        const s256 = createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url');
        if (s256 !== entry.challenge) return json(400, { error: 'invalid_grant', error_description: 'PKCE mismatch' });
        this.codes.delete(p.get('code')!);
        const idToken = await new SignJWT({ email: entry.email, email_verified: entry.verified ?? true, nonce: entry.nonce, name: 'SSO Person' })
          .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(this.issuer).setAudience(entry.aud ?? 'idp-client')
          .setSubject(`sub-${entry.email}`).setIssuedAt().setExpirationTime('5m')
          .sign(entry.rogue ? this.rogueKey : this.key);
        return json(200, { access_token: 'at', token_type: 'Bearer', id_token: idToken });
      }
      json(404, { error: 'not_found' });
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', () => r()));
    this.issuer = `http://localhost:${(this.server.address() as AddressInfo).port}`;
  }

  /** What the browser would do at the IdP: approve, and come back with a code. */
  approve(authorizeUrl: string, email: string, opts: { verified?: boolean; rogue?: boolean; aud?: string } = {}) {
    const u = new URL(authorizeUrl);
    const code = randomBytes(12).toString('hex');
    this.codes.set(code, { nonce: u.searchParams.get('nonce')!, challenge: u.searchParams.get('code_challenge')!, email, ...opts });
    return { code, state: u.searchParams.get('state')! };
  }
}

describe('Enterprise: API keys, SCIM, SSO (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const idp = new FakeIdp();
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    await idp.start();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.useBodyParser('json', { type: ['application/json', SCIM_JSON] }); // as main.ts
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    await app.init();
    prisma = app.get(PrismaService);
  });
  afterAll(async () => { await app.close(); idp.server.close(); });

  async function tenant(label: string): Promise<Tenant> {
    const email = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@acme.co.ke`;
    const password = 'SuperSecret123!';
    const s = await http().post('/api/v1/auth/signup').send({ tenantName: `${label} ${Date.now()}`, email, password, fullName: label });
    const l = await http().post('/api/v1/auth/login').send({ tenantSlug: s.body.tenantSlug, email, password });
    const auth = { Authorization: `Bearer ${l.body.accessToken}` };
    const me = await http().get('/api/v1/tenants/me').set(auth);
    return { auth, slug: s.body.tenantSlug, id: me.body.id, email, password };
  }
  const bearer = (k: string) => ({ Authorization: `Bearer ${k}` });

  // ---- API keys ---------------------------------------------------------------

  describe('API keys', () => {
    it('work with exactly the chosen permissions, are shown once, and stop on revoke', async () => {
      const t = await tenant('keys');
      const k = await http().post('/api/v1/api-keys').set(t.auth).send({ name: 'Reporting', kind: 'API', permissions: ['invoices:read'] });
      expect(k.status).toBe(201);
      expect(k.body.key).toMatch(/^ka_live_/);
      const listed = (await http().get('/api/v1/api-keys').set(t.auth)).body;
      expect(JSON.stringify(listed)).not.toContain(k.body.key);
      expect(listed[0]).not.toHaveProperty('keyHash');

      expect((await http().get('/api/v1/invoices').set(bearer(k.body.key))).status).toBe(200);
      expect((await http().post('/api/v1/customers').set(bearer(k.body.key)).send({ name: 'X' })).status).toBe(403);
      expect((await http().post('/api/v1/api-keys').set(bearer(k.body.key)).send({ name: 'x', kind: 'API', permissions: ['invoices:read'] })).status).toBe(403);

      expect((await http().delete(`/api/v1/api-keys/${k.body.id}`).set(t.auth)).status).toBe(200);
      expect((await http().get('/api/v1/invoices').set(bearer(k.body.key))).status).toBe(401);
    });

    it('cannot grant more than the creator has, or key-management powers; expired keys fail', async () => {
      const t = await tenant('keys2');
      expect((await http().post('/api/v1/api-keys').set(t.auth).send({ name: 'x', kind: 'API', permissions: ['made:up'] })).status).toBe(403);
      expect((await http().post('/api/v1/api-keys').set(t.auth).send({ name: 'x', kind: 'API', permissions: ['apikeys:manage'] })).status).toBe(400);
      expect((await http().post('/api/v1/api-keys').set(t.auth).send({ name: 'x', kind: 'API', permissions: [] })).status).toBe(400);
      const k = await http().post('/api/v1/api-keys').set(t.auth).send({ name: 'temp', kind: 'API', permissions: ['invoices:read'] });
      await prisma.apiKey.update({ where: { id: k.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await http().get('/api/v1/invoices').set(bearer(k.body.key))).status).toBe(401);
      expect((await http().get('/api/v1/invoices').set(bearer('ka_live_not-a-real-key'))).status).toBe(401);
    });

    it("a key sees only its own tenant's data; SCIM tokens can't call the normal API", async () => {
      const a = await tenant('kiso-a');
      const b = await tenant('kiso-b');
      const c = await http().post('/api/v1/customers').set(a.auth).send({ name: 'A only' });
      const bKey = await http().post('/api/v1/api-keys').set(b.auth).send({ name: 'b', kind: 'API', permissions: ['customers:manage'] });
      expect((await http().get(`/api/v1/customers/${c.body.id}`).set(bearer(bKey.body.key))).status).toBe(404);
      expect((await http().get('/api/v1/customers').set(bearer(bKey.body.key))).body).toEqual([]);
      const scim = await http().post('/api/v1/api-keys').set(a.auth).send({ name: 'idp', kind: 'SCIM' });
      expect(scim.body.key).toMatch(/^ka_scim_/);
      expect((await http().get('/api/v1/customers').set(bearer(scim.body.key))).status).toBe(401);
      // and normal keys can't call SCIM
      const aKey = await http().post('/api/v1/api-keys').set(a.auth).send({ name: 'a', kind: 'API', permissions: ['customers:manage'] });
      expect((await http().get('/api/v1/scim/v2/Users').set(bearer(aKey.body.key))).status).toBe(401);
    });
  });

  // ---- SCIM ---------------------------------------------------------------------

  describe('SCIM 2.0', () => {
    async function scimTenant(label: string) {
      const t = await tenant(label);
      const tok = await http().post('/api/v1/api-keys').set(t.auth).send({ name: 'Okta', kind: 'SCIM' });
      return { t, h: { ...bearer(tok.body.key), 'Content-Type': SCIM_JSON } };
    }
    const newUser = (email: string, extra: object = {}) => ({ schemas: [USER], userName: email, name: { givenName: 'Jane', familyName: 'Wanjiru' }, active: true, externalId: `ext-${email}`, ...extra });

    it('provisions a user (SCIM JSON), finds them by filter, refuses duplicates', async () => {
      const { h } = await scimTenant('scim');
      const email = `jane-${Date.now()}@acme.co.ke`;
      const c = await http().post('/api/v1/scim/v2/Users').set(h).send(JSON.stringify(newUser(email)));
      expect(c.status).toBe(201);
      expect(c.headers['content-type']).toContain('application/scim+json');
      expect(c.body).toMatchObject({ schemas: [USER], userName: email, displayName: 'Jane Wanjiru', active: true, externalId: `ext-${email}` });
      expect(c.body.meta.location).toContain('/api/v1/scim/v2/Users/');

      const list = (await http().get(`/api/v1/scim/v2/Users?filter=${encodeURIComponent(`userName eq "${email.toUpperCase()}"`)}`).set(h)).body;
      expect(list).toMatchObject({ totalResults: 1, Resources: [{ id: c.body.id }] });

      const dup = await http().post('/api/v1/scim/v2/Users').set(h).send(JSON.stringify(newUser(email)));
      expect(dup.status).toBe(409);
      expect(dup.body).toMatchObject({ scimType: 'uniqueness', status: '409' });
    });

    it('deactivation (PATCH or DELETE) ends the person’s access immediately', async () => {
      const { t, h } = await scimTenant('deprov');
      const email = `leaver-${Date.now()}@acme.co.ke`;
      const c = await http().post('/api/v1/scim/v2/Users').set(h).send(JSON.stringify(newUser(email)));
      // Give them a password we know, so we can prove they were really signed in.
      await prisma.user.update({ where: { id: c.body.id }, data: { passwordHash: await argon2.hash('Leaver-Pass-123') } });
      const l = await http().post('/api/v1/auth/login').send({ tenantSlug: t.slug, email, password: 'Leaver-Pass-123' });
      const their = bearer(l.body.accessToken);
      expect((await http().get('/api/v1/invoices').set(their)).status).toBe(200); // STAFF can read invoices

      const p = await http().patch(`/api/v1/scim/v2/Users/${c.body.id}`).set(h)
        .send(JSON.stringify({ schemas: [PATCH], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] }));
      expect(p.body.active).toBe(false);
      expect((await http().get('/api/v1/invoices').set(their)).status).toBe(401); // same token, now refused
      expect((await http().post('/api/v1/auth/login').send({ tenantSlug: t.slug, email, password: 'Leaver-Pass-123' })).status).toBe(401);

      expect((await http().delete(`/api/v1/scim/v2/Users/${c.body.id}`).set(h)).status).toBe(204);
    });

    it("won't deactivate the last owner, and stays inside its own tenant", async () => {
      const { t, h } = await scimTenant('owner');
      const owner = (await http().get(`/api/v1/scim/v2/Users?filter=${encodeURIComponent(`userName eq "${t.email}"`)}`).set(h)).body.Resources[0];
      const r = await http().patch(`/api/v1/scim/v2/Users/${owner.id}`).set(h)
        .send(JSON.stringify({ schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: false }] }));
      expect(r.status).toBe(409);

      const other = await scimTenant('owner-other');
      expect((await http().get(`/api/v1/scim/v2/Users/${owner.id}`).set(other.h)).status).toBe(404);
      expect((await http().patch(`/api/v1/scim/v2/Users/${owner.id}`).set(other.h)
        .send(JSON.stringify({ schemas: [PATCH], Operations: [{ op: 'replace', path: 'active', value: false }] }))).status).toBe(404);
      expect((await http().get('/api/v1/scim/v2/Users').set(other.h)).body.totalResults).toBe(1); // only its own owner
    });

    it('respects the plan’s user limit', async () => {
      const { t, h } = await scimTenant('seats');
      const plan = await prisma.plan.upsert({
        where: { code: 'E2E_ONESEAT' }, update: {}, create: { code: 'E2E_ONESEAT', name: 'One seat', priceMonthly: '0', maxUsers: 1, isPublic: false },
      });
      await http().get('/api/v1/billing').set(t.auth);
      await prisma.subscription.update({ where: { tenantId: t.id }, data: { planId: plan.id } });
      const r = await http().post('/api/v1/scim/v2/Users').set(h).send(JSON.stringify(newUser(`extra-${Date.now()}@acme.co.ke`)));
      expect(r.status).toBe(402);
      expect(r.body.schemas[0]).toContain('Error');
    });
  });

  // ---- SSO ------------------------------------------------------------------------

  describe('OIDC single sign-on', () => {
    async function ssoTenant(label: string, cfg: Record<string, unknown> = {}) {
      const t = await tenant(label);
      const res = await http().put('/api/v1/sso').set(t.auth).send({ issuer: idp.issuer, clientId: 'idp-client', clientSecret: 'idp-client-secret', ...cfg });
      expect(res.status).toBe(200);
      return t;
    }
    const start = async (slug: string) => {
      const r = await http().get(`/api/v1/auth/sso/${slug}/start`);
      expect(r.status).toBe(302);
      return r.headers.location as string;
    };
    const back = (code: string, state: string) => http().get(`/api/v1/auth/sso/callback?code=${code}&state=${state}`);

    it('signs an existing user in through the identity provider (PKCE, nonce, signature checked)', async () => {
      const t = await ssoTenant('sso');
      const cfg = (await http().get('/api/v1/sso').set(t.auth)).body;
      expect(cfg.connection).toMatchObject({ issuer: idp.issuer, hasClientSecret: true });
      expect(JSON.stringify(cfg)).not.toContain('idp-client-secret');
      expect(cfg.redirectUri).toBe('http://api.test/api/v1/auth/sso/callback');

      const authorize = await start(t.slug);
      expect(authorize.startsWith(`${idp.issuer}/authorize?`)).toBe(true);
      expect(new URL(authorize).searchParams.get('code_challenge_method')).toBe('S256');

      const { code, state } = idp.approve(authorize, t.email);
      const cb = await back(code, state);
      expect(cb.status).toBe(302);
      expect(cb.headers.location).toMatch(/^http:\/\/web\.test\/sso\/complete#accessToken=/);
      const frag = new URLSearchParams(new URL(cb.headers.location).hash.slice(1));
      expect((await http().get('/api/v1/tenants/me').set(bearer(frag.get('accessToken')!))).body.slug).toBe(t.slug);

      // The same callback can't be replayed.
      const replay = await back(code, state);
      expect(replay.headers.location).toContain('/login?ssoError=');
    });

    it('refuses forged tokens, wrong audience, unverified emails, other domains and unknown users', async () => {
      const t = await ssoTenant('sso-neg', { allowedDomains: ['acme.co.ke'] });
      const attempt = async (email: string, opts = {}) => {
        const a = idp.approve(await start(t.slug), email, opts);
        const loc = new URL((await back(a.code, a.state)).headers.location);
        expect(loc.pathname).toBe('/login');
        return loc.searchParams.get('ssoError') ?? '';
      };
      expect(await attempt(t.email, { rogue: true })).toContain('could not be verified');
      expect(await attempt(t.email, { aud: 'someone-else' })).toContain('could not be verified');
      expect(await attempt(t.email, { verified: false })).toContain('not verified');
      expect(await attempt('intruder@evil.example')).toContain('cannot sign in');
      expect(await attempt(`nobody-${Date.now()}@acme.co.ke`)).toContain('no account');
    });

    it('auto-provisions new people when enabled, with the default role', async () => {
      const t = await ssoTenant('sso-auto', { autoProvision: true, defaultRole: 'STAFF', allowedDomains: ['acme.co.ke'] });
      const email = `newbie-${Date.now()}@acme.co.ke`;
      const a = idp.approve(await start(t.slug), email);
      const loc = (await back(a.code, a.state)).headers.location;
      expect(loc).toContain('/sso/complete#');
      const u = await prisma.user.findFirstOrThrow({ where: { tenantId: t.id, email }, include: { roles: { include: { role: true } } } });
      expect(u).toMatchObject({ authSource: 'SSO', fullName: 'SSO Person' });
      expect(u.roles.map((r) => r.role.name)).toEqual(['STAFF']);
    });

    it('enforced SSO turns off password sign-in for everyone except owners', async () => {
      const t = await ssoTenant('sso-enf', { enforced: true });
      const staffEmail = `staff-${Date.now()}@acme.co.ke`;
      const scim = await http().post('/api/v1/api-keys').set(t.auth).send({ name: 'idp', kind: 'SCIM' });
      const u = await http().post('/api/v1/scim/v2/Users').set({ ...bearer(scim.body.key), 'Content-Type': SCIM_JSON })
        .send(JSON.stringify({ schemas: [USER], userName: staffEmail }));
      await prisma.user.update({ where: { id: u.body.id }, data: { passwordHash: await argon2.hash('Staff-Pass-123') } });

      const staff = await http().post('/api/v1/auth/login').send({ tenantSlug: t.slug, email: staffEmail, password: 'Staff-Pass-123' });
      expect(staff.status).toBe(403);
      expect(staff.body.message).toContain('single sign-on');
      expect((await http().post('/api/v1/auth/login').send({ tenantSlug: t.slug, email: t.email, password: t.password })).status).toBe(201); // owner: break-glass
    });

    it('refuses identity provider URLs that point at internal networks (SSRF)', async () => {
      const t = await tenant('ssrf');
      for (const issuer of ['https://169.254.169.254', 'https://10.0.0.8', 'http://example.com', 'file:///etc/passwd']) {
        const r = await http().put('/api/v1/sso').set(t.auth).send({ issuer, clientId: 'x', clientSecret: 'y' });
        expect(r.status).toBe(400);
      }
    });
  });
});
