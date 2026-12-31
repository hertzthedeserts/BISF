import { createHash, randomBytes } from 'crypto';
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { BillingService } from '../billing/billing.service';
import { decryptSecret, encryptSecret } from '../etims/secret-box';
import { ensureSystemRole } from '../common/system-roles';
import { assertPublicUrl, assertUrlShape, safeFetchJson, UnsafeUrlError } from './safe-fetch';

const STATE_TTL_MS = 10 * 60_000;
const b64url = (b: Buffer) => b.toString('base64url');

interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string }

export interface SsoConfigInput {
  issuer: string; clientId: string; clientSecret?: string; allowedDomains?: string[];
  autoProvision?: boolean; defaultRole?: 'STAFF' | 'ADMIN'; enforced?: boolean; enabled?: boolean;
}

/** Login failures are shown to the person on the login page; keep them helpful but never revealing. */
class SsoLoginError extends Error {}

@Injectable()
export class SsoService {
  private readonly log = new Logger('SSO');
  private readonly jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly billing: BillingService,
  ) {}

  private get apiPublicUrl() {
    return (process.env.API_PUBLIC_URL ?? `http://localhost:${process.env.API_PORT ?? 4000}`).replace(/\/+$/, '');
  }
  private get webOrigin() {
    return (process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/+$/, '');
  }
  redirectUri() {
    return `${this.apiPublicUrl}/api/v1/auth/sso/callback`;
  }

  /** OIDC discovery, validated: the document must name the issuer we asked for, and all endpoints must be safe. */
  async discover(issuer: string): Promise<Discovery> {
    const iss = issuer.replace(/\/+$/, '');
    const d = await safeFetchJson(`${iss}/.well-known/openid-configuration`);
    if (typeof d?.issuer !== 'string' || d.issuer.replace(/\/+$/, '') !== iss) {
      throw new UnsafeUrlError('The discovery document names a different issuer');
    }
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) {
      if (typeof d[k] !== 'string') throw new UnsafeUrlError(`Discovery document has no ${k}`);
      assertUrlShape(d[k]);
    }
    return d;
  }

  // ---- tenant configuration ----------------------------------------------------

  async getConfig(tenantId: string) {
    const c = await this.prisma.ssoConnection.findUnique({ where: { tenantId } });
    if (!c) return { connection: null, redirectUri: this.redirectUri() };
    const { clientSecretEncrypted, ...rest } = c;
    return { connection: { ...rest, hasClientSecret: !!clientSecretEncrypted }, redirectUri: this.redirectUri() };
  }

  async saveConfig(tenantId: string, userId: string, dto: SsoConfigInput) {
    const issuer = dto.issuer.trim().replace(/\/+$/, '');
    try { await this.discover(issuer); } catch (e) {
      throw new BadRequestException(`Could not use this identity provider: ${e instanceof Error ? e.message : e}`);
    }
    const existing = await this.prisma.ssoConnection.findUnique({ where: { tenantId } });
    if (!existing && !dto.clientSecret) throw new BadRequestException('clientSecret is required');
    const domains = [...new Set((dto.allowedDomains ?? []).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean))];
    const data = {
      issuer, clientId: dto.clientId.trim(), allowedDomains: domains,
      autoProvision: dto.autoProvision ?? false, defaultRole: dto.defaultRole ?? 'STAFF',
      enforced: dto.enforced ?? false, enabled: dto.enabled ?? true,
      ...(dto.clientSecret && { clientSecretEncrypted: encryptSecret(dto.clientSecret) }),
    };
    if (existing) await this.prisma.ssoConnection.update({ where: { tenantId }, data });
    else await this.prisma.ssoConnection.create({ data: { tenantId, ...data, clientSecretEncrypted: data.clientSecretEncrypted! } });
    await this.audit.record({
      tenantId, userId, action: 'SSO_CONFIGURED', resourceType: 'SsoConnection',
      newState: { issuer, clientId: data.clientId, allowedDomains: domains, autoProvision: data.autoProvision, enforced: data.enforced, enabled: data.enabled, secretChanged: !!dto.clientSecret },
    });
    return this.getConfig(tenantId);
  }

  async deleteConfig(tenantId: string, userId: string) {
    const res = await this.prisma.ssoConnection.deleteMany({ where: { tenantId } });
    if (!res.count) throw new NotFoundException('Single sign-on is not configured');
    await this.audit.record({ tenantId, userId, action: 'SSO_REMOVED', resourceType: 'SsoConnection' });
    return { ok: true };
  }

  // ---- login flow -----------------------------------------------------------------

  /** Step 1: returns the identity provider URL to send the browser to. */
  async start(tenantSlug: string): Promise<string> {
    try {
      const tenant = await this.prisma.tenant.findUnique({ where: { slug: tenantSlug }, include: { ssoConnection: true } });
      const c = tenant?.ssoConnection;
      if (!tenant || tenant.status !== 'ACTIVE' || !c?.enabled) throw new SsoLoginError('Single sign-on is not set up for this business');
      const d = await this.discover(c.issuer);

      const state = b64url(randomBytes(32));
      const nonce = b64url(randomBytes(32));
      const codeVerifier = b64url(randomBytes(48));
      await this.prisma.ssoLoginState.deleteMany({ where: { expiresAt: { lt: new Date() } } }); // housekeeping
      await this.prisma.ssoLoginState.create({
        data: { id: state, tenantId: tenant.id, nonce, codeVerifier, expiresAt: new Date(Date.now() + STATE_TTL_MS) },
      });

      const u = new URL(d.authorization_endpoint);
      u.search = new URLSearchParams({
        response_type: 'code', client_id: c.clientId, redirect_uri: this.redirectUri(), scope: 'openid email profile',
        state, nonce, code_challenge: b64url(createHash('sha256').update(codeVerifier).digest()), code_challenge_method: 'S256',
      }).toString();
      return u.toString();
    } catch (e) {
      return this.failure(e, tenantSlug);
    }
  }

  /** Step 2: the identity provider sends the browser back here. Returns where to send it next. */
  async callback(q: { code?: string; state?: string; error?: string; error_description?: string }, meta: { ipAddress?: string; userAgent?: string }): Promise<string> {
    let slug: string | undefined;
    try {
      if (!q.state) throw new SsoLoginError('The sign-in link was incomplete. Please try again.');
      // Single use: delete as we read, so a replayed callback fails.
      const st = await this.prisma.ssoLoginState.findUnique({ where: { id: q.state } });
      if (st) await this.prisma.ssoLoginState.delete({ where: { id: st.id } }).catch(() => {});
      if (!st || st.expiresAt < new Date()) throw new SsoLoginError('The sign-in attempt expired. Please try again.');

      const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: st.tenantId }, include: { ssoConnection: true } });
      slug = tenant.slug;
      const c = tenant.ssoConnection;
      if (tenant.status !== 'ACTIVE' || !c?.enabled) throw new SsoLoginError('Single sign-on is not available for this business');
      if (q.error) throw new SsoLoginError(`Your identity provider declined the sign-in${q.error_description ? `: ${q.error_description}` : ''}`);
      if (!q.code) throw new SsoLoginError('The sign-in link was incomplete. Please try again.');

      const d = await this.discover(c.issuer);
      const tokens = await safeFetchJson(d.token_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({
          grant_type: 'authorization_code', code: q.code, redirect_uri: this.redirectUri(),
          client_id: c.clientId, client_secret: decryptSecret(c.clientSecretEncrypted), code_verifier: st.codeVerifier,
        }).toString(),
      });
      if (typeof tokens?.id_token !== 'string') throw new SsoLoginError('Your identity provider did not return an ID token');

      await assertPublicUrl(d.jwks_uri);
      let jwks = this.jwks.get(d.jwks_uri);
      if (!jwks) { jwks = createRemoteJWKSet(new URL(d.jwks_uri), { timeoutDuration: 10_000 }); this.jwks.set(d.jwks_uri, jwks); }
      const { payload } = await jwtVerify(tokens.id_token, jwks, { issuer: d.issuer, audience: c.clientId, clockTolerance: 60 })
        .catch(() => { throw new SsoLoginError('The sign-in token could not be verified'); });
      if (payload.nonce !== st.nonce) throw new SsoLoginError('The sign-in token could not be verified');

      const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
      if (!email) throw new SsoLoginError('Your identity provider did not share an email address');
      if (payload.email_verified === false) throw new SsoLoginError('Your email address is not verified with your identity provider');
      const domain = email.split('@')[1];
      if (c.allowedDomains.length && !c.allowedDomains.includes(domain)) throw new SsoLoginError(`Accounts from ${domain} cannot sign in to this business`);

      const include = { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } } as const;
      let user = await this.prisma.user.findUnique({ where: { tenantId_email: { tenantId: tenant.id, email } }, include });
      if (!user) {
        if (!c.autoProvision) throw new SsoLoginError('There is no account for this email in this business. Ask your administrator to add you.');
        try { await this.billing.assertCan(tenant.id, 'ADD_USER'); } catch { throw new SsoLoginError('This business has no free user seats. Ask your administrator.'); }
        const passwordHash = await argon2.hash(randomBytes(32).toString('hex'), { type: argon2.argon2id });
        const created = await this.prisma.$transaction(async (tx: any) => {
          const role = await ensureSystemRole(tx, tenant.id, c.defaultRole);
          const u = await tx.user.create({
            data: { tenantId: tenant.id, email, fullName: typeof payload.name === 'string' ? payload.name.slice(0, 200) : null, passwordHash, authSource: 'SSO' },
          });
          await tx.userRole.create({ data: { userId: u.id, roleId: role.id } });
          return u;
        });
        await this.audit.record({ tenantId: tenant.id, userId: created.id, action: 'USER_PROVISIONED_SSO', resourceType: 'User', resourceId: created.id, newState: { email, role: c.defaultRole } });
        user = await this.prisma.user.findUniqueOrThrow({ where: { id: created.id }, include });
      }
      if (!user.isActive) throw new SsoLoginError('This account is deactivated. Ask your administrator.');

      const session = await this.auth.issueSession(user, tenant, meta, 'SSO');
      const frag = new URLSearchParams({ accessToken: session.accessToken, refreshToken: session.refreshToken, tenantSlug: tenant.slug });
      // Tokens go in the fragment: browsers never send it to any server or into logs/Referer.
      return `${this.webOrigin}/sso/complete#${frag.toString()}`;
    } catch (e) {
      return this.failure(e, slug);
    }
  }

  private failure(e: unknown, slug?: string): string {
    const message = e instanceof SsoLoginError ? e.message
      : e instanceof UnsafeUrlError ? 'Your identity provider could not be reached safely. Ask your administrator to check the SSO settings.'
      : 'Single sign-on failed. Please try again or use your password.';
    if (!(e instanceof SsoLoginError)) this.log.warn(`SSO failure: ${e instanceof Error ? e.message : e}`);
    const q = new URLSearchParams({ ssoError: message, ...(slug && { tenant: slug }) });
    return `${this.webOrigin}/login?${q.toString()}`;
  }
}
