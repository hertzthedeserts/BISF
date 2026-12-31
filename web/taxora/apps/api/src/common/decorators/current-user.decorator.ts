import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface RequestUser {
  userId: string;
  tenantId: string;
  roles: string[];
  permissions: string[];
  /** Set when the request was made with an API key; userId is then the key's creator. */
  apiKeyId?: string;
}

// Pulled from the validated JWT payload by JwtAuthGuard/JwtStrategy.
// Use this in controllers instead of reading req.user directly, so the
// shape is enforced in one place.
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestUser => {
    const request = ctx.switchToHttp().getRequest();
    return request.user;
  },
);
