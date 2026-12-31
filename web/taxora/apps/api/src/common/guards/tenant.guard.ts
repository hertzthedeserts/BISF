import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../decorators/current-user.decorator';

// Resolves the tenant context for every authenticated request. Combined
// with JwtAuthGuard, this guarantees:
//   1. The caller is authenticated (JwtAuthGuard: JWT or API key)
//   2. The caller's tenantId is known
//   3. (Phase 7) The user is STILL active and the tenant is not suspended —
//      checked against the database on every request, so deactivating a
//      user (e.g. via SCIM) or suspending a tenant takes effect immediately,
//      not when the 15-minute access token happens to expire.
//
// A resource route (e.g. GET /invoices/:id) must ALSO verify the resource's
// own tenantId matches request.user.tenantId — this guard only proves the
// CALLER belongs to a tenant. See tenant-isolation.e2e-spec.ts.
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user: RequestUser | undefined = request.user;
    if (!user?.tenantId) throw new ForbiddenException('No tenant context on request');

    const row = await this.prisma.user.findFirst({
      where: { id: user.userId, tenantId: user.tenantId },
      select: { isActive: true, tenant: { select: { status: true } } },
    });
    if (!row || !row.isActive) throw new UnauthorizedException('This account is no longer active');
    if (row.tenant.status !== 'ACTIVE') {
      throw new ForbiddenException('This business account is suspended. Contact support to restore access.');
    }
    return true;
  }
}
