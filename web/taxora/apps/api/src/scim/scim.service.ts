import { randomBytes } from 'crypto';
import { HttpException, Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { BillingService, PaymentRequiredException } from '../billing/billing.service';
import { ensureSystemRole } from '../common/system-roles';

// SCIM 2.0 (RFC 7643/7644) Users resource, the subset identity providers
// (Okta, Microsoft Entra ID, JumpCloud…) use to provision and deprovision.

export const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
const LIST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const ERROR_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:Error';
const PATCH_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function scimError(status: number, detail: string, scimType?: string): HttpException {
  return new HttpException({ schemas: [ERROR_SCHEMA], status: String(status), ...(scimType && { scimType }), detail }, status);
}

interface UserChanges { email?: string; fullName?: string | null; active?: boolean; externalId?: string | null }

/** Full name from the SCIM ways of saying it. */
function nameFrom(body: any): string | null | undefined {
  const formatted = body?.name?.formatted ?? body?.displayName;
  if (typeof formatted === 'string' && formatted.trim()) return formatted.trim().slice(0, 200);
  const parts = [body?.name?.givenName, body?.name?.familyName].filter((p) => typeof p === 'string' && p.trim());
  return parts.length ? parts.join(' ').slice(0, 200) : undefined;
}

function emailFrom(body: any): string | undefined {
  const raw = typeof body?.userName === 'string' ? body.userName
    : Array.isArray(body?.emails) ? (body.emails.find((e: any) => e?.primary)?.value ?? body.emails[0]?.value) : undefined;
  return typeof raw === 'string' ? raw.trim().toLowerCase() : undefined;
}

/** Applies a SCIM PatchOp to a change set. Unknown attributes are ignored, as most service providers do. */
export function applyPatch(body: any): UserChanges {
  if (!Array.isArray(body?.schemas) || !body.schemas.includes(PATCH_SCHEMA) || !Array.isArray(body?.Operations)) {
    throw scimError(400, 'Expected a PatchOp with Operations', 'invalidSyntax');
  }
  const out: UserChanges = {};
  const bool = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() === 'true' : Boolean(v));
  const set = (path: string, value: any, remove: boolean) => {
    const p = path.toLowerCase();
    if (p === 'active') out.active = remove ? false : bool(value);
    else if (p === 'username') { if (!remove && typeof value === 'string') out.email = value.trim().toLowerCase(); }
    else if (p === 'displayname' || p === 'name.formatted') out.fullName = remove ? null : String(value ?? '').trim() || null;
    else if (p === 'externalid') out.externalId = remove ? null : String(value);
    else if (p.startsWith('emails')) { if (!remove) { const v = typeof value === 'string' ? value : emailFrom({ emails: Array.isArray(value) ? value : [value] }); if (v) out.email = v.trim().toLowerCase(); } }
    else if (p === 'name') { const n = nameFrom({ name: value }); if (n !== undefined) out.fullName = n; }
  };
  for (const op of body.Operations) {
    const kind = String(op?.op ?? '').toLowerCase();
    if (!['add', 'replace', 'remove'].includes(kind)) throw scimError(400, `Unsupported op "${op?.op}"`, 'invalidSyntax');
    if (op.path) set(String(op.path), op.value, kind === 'remove');
    else if (op.value && typeof op.value === 'object') for (const [k, v] of Object.entries(op.value)) set(k, v, false);
  }
  return out;
}

/** Supports the filters IdPs actually send: `userName eq "x"` and `externalId eq "x"`. */
export function parseFilter(filter?: string): { field: 'email' | 'externalId'; value: string } | null {
  if (!filter) return null;
  const m = filter.match(/^\s*(userName|externalId|emails(?:\.value)?)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i);
  if (!m) throw scimError(400, 'Only `userName eq "…"` and `externalId eq "…"` filters are supported', 'invalidFilter');
  const field = m[1].toLowerCase() === 'externalid' ? 'externalId' : 'email';
  return { field, value: field === 'email' ? m[2].toLowerCase() : m[2] };
}

@Injectable()
export class ScimService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly billing: BillingService) {}

  toResource(u: any, base: string) {
    return {
      schemas: [USER_SCHEMA], id: u.id, ...(u.externalId && { externalId: u.externalId }),
      userName: u.email, displayName: u.fullName ?? undefined, name: { formatted: u.fullName ?? undefined },
      emails: [{ value: u.email, primary: true, type: 'work' }], active: u.isActive,
      meta: { resourceType: 'User', created: u.createdAt, lastModified: u.updatedAt, location: `${base}/Users/${u.id}` },
    };
  }

  async list(tenantId: string, base: string, filter?: string, startIndex = 1, count = 100) {
    const f = parseFilter(filter);
    const where = { tenantId, ...(f && { [f.field]: f.value }) };
    const take = Math.min(Math.max(count, 0), 200);
    const skip = Math.max(startIndex, 1) - 1;
    const [total, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({ where, orderBy: { createdAt: 'asc' }, skip, take }),
    ]);
    return { schemas: [LIST_SCHEMA], totalResults: total, startIndex: skip + 1, itemsPerPage: users.length, Resources: users.map((u) => this.toResource(u, base)) };
  }

  private async find(tenantId: string, id: string) {
    const u = /^[0-9a-f-]{36}$/i.test(id) ? await this.prisma.user.findFirst({ where: { id, tenantId } }) : null;
    if (!u) throw scimError(404, 'User not found');
    return u;
  }

  async get(tenantId: string, id: string, base: string) {
    return this.toResource(await this.find(tenantId, id), base);
  }

  async create(tenantId: string, actorId: string, body: any, base: string) {
    const email = emailFrom(body);
    if (!email || !EMAIL_RE.test(email)) throw scimError(400, 'userName must be an email address', 'invalidValue');
    if (await this.prisma.user.findFirst({ where: { tenantId, email } })) throw scimError(409, 'A user with this userName already exists', 'uniqueness');
    const active = body?.active === undefined ? true : Boolean(body.active);
    if (active) await this.assertSeat(tenantId);

    // SCIM users sign in with SSO; their password is a random value nobody knows.
    const passwordHash = await argon2.hash(randomBytes(32).toString('hex'), { type: argon2.argon2id });
    const user = await this.prisma.$transaction(async (tx: any) => {
      const role = await ensureSystemRole(tx, tenantId, 'STAFF');
      const u = await tx.user.create({
        data: {
          tenantId, email, fullName: nameFrom(body) ?? null, isActive: active, passwordHash, authSource: 'SCIM',
          externalId: typeof body?.externalId === 'string' ? body.externalId : null,
        },
      });
      await tx.userRole.create({ data: { userId: u.id, roleId: role.id } });
      return u;
    });
    await this.audit.record({ tenantId, userId: actorId, action: 'USER_PROVISIONED_SCIM', resourceType: 'User', resourceId: user.id, newState: { email, active } });
    return this.toResource(user, base);
  }

  async replace(tenantId: string, actorId: string, id: string, body: any, base: string) {
    const email = emailFrom(body);
    if (!email || !EMAIL_RE.test(email)) throw scimError(400, 'userName must be an email address', 'invalidValue');
    return this.update(tenantId, actorId, id, {
      email, fullName: nameFrom(body) ?? null, active: body?.active === undefined ? true : Boolean(body.active),
      externalId: typeof body?.externalId === 'string' ? body.externalId : null,
    }, base);
  }

  patch(tenantId: string, actorId: string, id: string, body: any, base: string) {
    return this.update(tenantId, actorId, id, applyPatch(body), base);
  }

  /** DELETE deactivates rather than erases, so history (invoices, audit) keeps its author. */
  async remove(tenantId: string, actorId: string, id: string) {
    await this.update(tenantId, actorId, id, { active: false }, '');
  }

  private async assertSeat(tenantId: string) {
    try {
      await this.billing.assertCan(tenantId, 'ADD_USER');
    } catch (e) {
      if (e instanceof PaymentRequiredException) throw scimError(402, (e.getResponse() as any).message);
      throw e;
    }
  }

  private async update(tenantId: string, actorId: string, id: string, c: UserChanges, base: string) {
    const before = await this.find(tenantId, id);
    if (c.email && c.email !== before.email) {
      if (!EMAIL_RE.test(c.email)) throw scimError(400, 'userName must be an email address', 'invalidValue');
      if (await this.prisma.user.findFirst({ where: { tenantId, email: c.email } })) throw scimError(409, 'A user with this userName already exists', 'uniqueness');
    }
    if (c.active === true && !before.isActive) await this.assertSeat(tenantId);
    if (c.active === false && before.isActive) {
      // Never let provisioning lock a business out of its own account.
      const isOwner = await this.prisma.userRole.findFirst({ where: { userId: id, role: { name: 'OWNER' } } });
      if (isOwner) {
        const owners = await this.prisma.user.count({ where: { tenantId, isActive: true, roles: { some: { role: { name: 'OWNER' } } } } });
        if (owners <= 1) throw scimError(409, 'Cannot deactivate the last active owner of this business', 'mutability');
      }
    }

    const data: Record<string, unknown> = {};
    if (c.email !== undefined) data.email = c.email;
    if (c.fullName !== undefined) data.fullName = c.fullName;
    if (c.active !== undefined) data.isActive = c.active;
    if (c.externalId !== undefined) data.externalId = c.externalId;
    const after = await this.prisma.user.update({ where: { id }, data });

    if (c.active === false && before.isActive) {
      await this.prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record({ tenantId, userId: actorId, action: 'USER_DEACTIVATED_SCIM', resourceType: 'User', resourceId: id, previousState: { email: before.email } });
    } else {
      await this.audit.record({
        tenantId, userId: actorId, action: 'USER_UPDATED_SCIM', resourceType: 'User', resourceId: id,
        previousState: { email: before.email, fullName: before.fullName, active: before.isActive }, newState: data,
      });
    }
    return this.toResource(after, base);
  }
}
