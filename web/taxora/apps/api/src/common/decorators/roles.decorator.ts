import { SetMetadata } from '@nestjs/common';

export const ROLES_KEY = 'roles';
export const PERMISSIONS_KEY = 'permissions';

// Usage: @Roles('OWNER', 'ADMIN')
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);

// Usage: @RequirePermissions('users:manage')
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
