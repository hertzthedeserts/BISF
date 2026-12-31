import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY, ROLES_KEY } from '../decorators/roles.decorator';
import type { RequestUser } from '../decorators/current-user.decorator';

// Runs AFTER JwtAuthGuard/TenantGuard. Checks role and/or permission
// metadata set via @Roles(...) / @RequirePermissions(...) against the
// authenticated user's roles/permissions (already resolved onto the
// JWT payload at login — see auth.service.ts).
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles?.length && !requiredPermissions?.length) return true;

    const request = context.switchToHttp().getRequest();
    const user: RequestUser | undefined = request.user;
    if (!user) return false;

    const hasRole = !requiredRoles?.length || requiredRoles.some((r) => user.roles.includes(r));
    const hasPermission =
      !requiredPermissions?.length || requiredPermissions.every((p) => user.permissions.includes(p));

    return hasRole && hasPermission;
  }
}
