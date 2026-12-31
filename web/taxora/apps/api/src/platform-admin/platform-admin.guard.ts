import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';

export const PLATFORM_AUDIENCE = 'kenyan-avalara-platform-admin';

export interface PlatformAdminContext {
  id: string;
  email: string;
}

export function platformSecret(): string {
  const s = process.env.PLATFORM_JWT_SECRET;
  if (!s || s.length < 32) throw new ServiceUnavailableException('The platform admin API is not configured (PLATFORM_JWT_SECRET)');
  if (s === process.env.JWT_ACCESS_SECRET) throw new ServiceUnavailableException('PLATFORM_JWT_SECRET must differ from JWT_ACCESS_SECRET');
  return s;
}

/**
 * Admits platform admins only: their tokens are signed with a different
 * secret AND audience than tenant tokens, and the admin must still be active.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException();
    let payload: { sub: string; kind?: string };
    try {
      payload = await this.jwt.verifyAsync(token, { secret: platformSecret(), audience: PLATFORM_AUDIENCE });
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      throw new UnauthorizedException();
    }
    if (payload.kind !== 'platform') throw new UnauthorizedException();
    const admin = await this.prisma.platformAdmin.findUnique({ where: { id: payload.sub } });
    if (!admin?.isActive) throw new UnauthorizedException();
    req.platformAdmin = { id: admin.id, email: admin.email } satisfies PlatformAdminContext;
    return true;
  }
}
