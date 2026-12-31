import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Creates a brand-new tenant + its first user, who is granted the
   * seeded OWNER role for that tenant. This is the ONLY signup path —
   * there is no "join an existing tenant by email" flow yet; that
   * belongs to a later phase (invitations).
   */
  async signup(dto: SignupDto) {
    const baseSlug = slugify(dto.tenantName);
    let slug = baseSlug;
    let suffix = 1;
    while (await this.prisma.tenant.findUnique({ where: { slug } })) {
      slug = `${baseSlug}-${suffix++}`;
    }

    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });

    const result = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: { name: dto.tenantName, slug },
      });

      const ownerRole = await tx.role.create({
        data: { tenantId: tenant.id, name: 'OWNER', isSystem: true },
      });

      // Attach every existing permission to OWNER. Later phases that
      // add new Permission rows should also grant them to OWNER as
      // part of their own migration/seed step.
      const permissions = await tx.permission.findMany();
      if (permissions.length) {
        await tx.rolePermission.createMany({
          data: permissions.map((p) => ({ roleId: ownerRole.id, permissionId: p.id })),
        });
      }

      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          email: dto.email.toLowerCase(),
          passwordHash,
          fullName: dto.fullName,
        },
      });

      await tx.userRole.create({ data: { userId: user.id, roleId: ownerRole.id } });

      return { tenant, user };
    });

    await this.audit.record({
      tenantId: result.tenant.id,
      userId: result.user.id,
      action: 'TENANT_CREATED',
      resourceType: 'Tenant',
      resourceId: result.tenant.id,
    });

    return { tenantSlug: result.tenant.slug };
  }

  async login(dto: LoginDto, meta: { ipAddress?: string; userAgent?: string }) {
    const tenant = await this.prisma.tenant.findUnique({ where: { slug: dto.tenantSlug } });
    if (!tenant) throw new UnauthorizedException('Invalid credentials');

    const user = await this.prisma.user.findUnique({
      where: { tenantId_email: { tenantId: tenant.id, email: dto.email.toLowerCase() } },
      include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } },
    });

    const genericError = new UnauthorizedException('Invalid credentials');
    if (!user || !user.isActive) {
      await this.recordFailedLogin(tenant.id, dto.email);
      throw genericError;
    }

    const validPassword = await argon2.verify(user.passwordHash, dto.password);
    if (!validPassword) {
      await this.recordFailedLogin(tenant.id, dto.email, user.id);
      throw genericError;
    }

    if (user.mfaEnabled) {
      if (!dto.totpCode || !this.verifyTotp(user.mfaSecret!, dto.totpCode)) {
        throw new UnauthorizedException('Invalid or missing MFA code');
      }
    }

    // Phase 7 checks come AFTER the password, so they never reveal whether an account exists.
    if (tenant.status !== 'ACTIVE') {
      throw new ForbiddenException('This business account is suspended. Contact support to restore access.');
    }
    const roles = user.roles.map((ur) => ur.role.name);
    const sso = await this.prisma.ssoConnection.findUnique({ where: { tenantId: tenant.id } });
    if (sso?.enabled && sso.enforced && !roles.includes('OWNER')) {
      throw new ForbiddenException('This business requires single sign-on. Use "Sign in with SSO".');
    }

    return this.issueSession(user, tenant, meta, 'PASSWORD');
  }

  /**
   * Issues an access + refresh token pair for a user who has already proven
   * who they are (password, or an identity provider via SSO).
   */
  async issueSession(
    user: { id: string; roles: { role: { name: string; permissions: { permission: { key: string } }[] } }[] },
    tenant: { id: string; slug: string },
    meta: { ipAddress?: string; userAgent?: string },
    method: 'PASSWORD' | 'SSO',
  ) {
    const roles = user.roles.map((ur) => ur.role.name);
    const permissions = [
      ...new Set(
        user.roles.flatMap((ur) => ur.role.permissions.map((rp) => rp.permission.key)),
      ),
    ];

    const accessToken = this.jwt.sign(
      { sub: user.id, tenantId: tenant.id, roles, permissions },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: process.env.JWT_ACCESS_TTL ?? '15m' },
    );

    const refreshToken = randomBytes(48).toString('hex');
    const refreshTokenHash = await argon2.hash(refreshToken, { type: argon2.argon2id });
    const expiresAt = new Date(Date.now() + this.parseTtlMs(process.env.JWT_REFRESH_TTL ?? '7d'));

    await this.prisma.session.create({
      data: {
        tenantId: tenant.id,
        userId: user.id,
        refreshTokenHash,
        userAgent: meta.userAgent,
        ipAddress: meta.ipAddress,
        expiresAt,
      },
    });

    await this.audit.record({
      tenantId: tenant.id,
      userId: user.id,
      action: method === 'SSO' ? 'LOGIN_SUCCESS_SSO' : 'LOGIN_SUCCESS',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { accessToken, refreshToken, tenantSlug: tenant.slug };
  }

  async logout(sessionUserId: string, tenantId: string, refreshToken: string) {
    const sessions = await this.prisma.session.findMany({
      where: { userId: sessionUserId, tenantId, revokedAt: null },
    });
    for (const session of sessions) {
      if (await argon2.verify(session.refreshTokenHash, refreshToken)) {
        await this.prisma.session.update({
          where: { id: session.id },
          data: { revokedAt: new Date() },
        });
        break;
      }
    }
    await this.audit.record({ tenantId, userId: sessionUserId, action: 'LOGOUT' });
    return { success: true };
  }

  private async recordFailedLogin(tenantId: string, email: string, userId?: string) {
    await this.audit.record({
      tenantId,
      userId,
      action: 'LOGIN_FAILED',
      resourceType: 'User',
      newState: { email },
    });
  }

  private parseTtlMs(ttl: string): number {
    const match = ttl.match(/^(\d+)([smhd])$/);
    if (!match) return 7 * 24 * 60 * 60 * 1000;
    const value = Number(match[1]);
    const unit = match[2];
    const unitMs = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit]!;
    return value * unitMs;
  }

  // Placeholder verification hook — wire up a real TOTP library
  // (e.g. `otplib`) here before enabling MFA enforcement in production.
  // Kept isolated so swapping the implementation doesn't touch callers.
  private verifyTotp(_secret: string, _code: string): boolean {
    throw new Error('TOTP verification not yet implemented — wire up otplib before enabling MFA');
  }
}
