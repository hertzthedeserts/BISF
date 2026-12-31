import { createHash, randomBytes } from 'crypto';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { RequestUser } from '../common/decorators/current-user.decorator';

export type KeyKind = 'API' | 'SCIM';

const PREFIX: Record<KeyKind, string> = { API: 'ka_live_', SCIM: 'ka_scim_' };
const PUBLIC_SELECT = {
  id: true, kind: true, name: true, prefix: true, permissions: true, expiresAt: true, lastUsedAt: true, revokedAt: true, createdAt: true,
  createdById: true,
} as const;

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

/**
 * Tenant API keys and SCIM tokens. Keys are 192-bit random secrets shown
 * once at creation; only their SHA-256 is stored (a fast hash is fine for
 * high-entropy secrets, unlike passwords). Revocation is immediate.
 */
@Injectable()
export class ApiKeysService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  list(tenantId: string) {
    return this.prisma.apiKey.findMany({ where: { tenantId }, select: PUBLIC_SELECT, orderBy: { createdAt: 'desc' } });
  }

  async create(user: RequestUser, dto: { name: string; kind: KeyKind; permissions?: string[]; expiresInDays?: number }) {
    if (user.apiKeyId) throw new ForbiddenException('API keys cannot create other keys; sign in as a person');
    let permissions: string[] = [];
    if (dto.kind === 'API') {
      permissions = [...new Set(dto.permissions ?? [])];
      if (!permissions.length) throw new BadRequestException('Choose at least one permission for the key');
      const notHeld = permissions.filter((p) => !user.permissions.includes(p));
      if (notHeld.length) throw new ForbiddenException(`You can only give a key permissions you have yourself (missing: ${notHeld.join(', ')})`);
      if (permissions.includes('apikeys:manage') || permissions.includes('sso:manage') || permissions.includes('billing:manage')) {
        throw new BadRequestException('Keys cannot manage keys, single sign-on or billing');
      }
    } else if (!user.permissions.includes('users:manage')) {
      throw new ForbiddenException('Creating a SCIM token needs the users:manage permission');
    }

    const key = PREFIX[dto.kind] + randomBytes(24).toString('base64url');
    const row = await this.prisma.apiKey.create({
      data: {
        tenantId: user.tenantId, kind: dto.kind, name: dto.name.trim(), prefix: key.slice(0, 14), keyHash: hashKey(key),
        permissions, createdById: user.userId,
        expiresAt: dto.expiresInDays ? new Date(Date.now() + dto.expiresInDays * 86_400_000) : null,
      },
      select: PUBLIC_SELECT,
    });
    await this.audit.record({
      tenantId: user.tenantId, userId: user.userId, action: dto.kind === 'SCIM' ? 'SCIM_TOKEN_CREATED' : 'API_KEY_CREATED',
      resourceType: 'ApiKey', resourceId: row.id, newState: { name: row.name, prefix: row.prefix, permissions, expiresAt: row.expiresAt },
    });
    return { ...row, key }; // the only time the full key is ever returned
  }

  async revoke(user: RequestUser, id: string) {
    const res = await this.prisma.apiKey.updateMany({ where: { id, tenantId: user.tenantId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (res.count !== 1) throw new NotFoundException('No active key with this ID');
    await this.audit.record({ tenantId: user.tenantId, userId: user.userId, action: 'API_KEY_REVOKED', resourceType: 'ApiKey', resourceId: id });
    return { ok: true };
  }

  /** Resolves a presented key. Same error for unknown, revoked and expired keys. */
  async authenticate(key: string, kind: KeyKind): Promise<RequestUser> {
    const row = await this.prisma.apiKey.findUnique({ where: { keyHash: hashKey(key) } });
    const now = new Date();
    if (!row || row.kind !== kind || row.revokedAt || (row.expiresAt && row.expiresAt <= now)) {
      throw new UnauthorizedException('Invalid or revoked key');
    }
    if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) {
      await this.prisma.apiKey.update({ where: { id: row.id }, data: { lastUsedAt: now } }); // at most once a minute
    }
    return { userId: row.createdById, tenantId: row.tenantId, roles: [], permissions: row.permissions, apiKeyId: row.id };
  }
}
