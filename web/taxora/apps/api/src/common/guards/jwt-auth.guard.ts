import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiKeysService } from '../../api-keys/api-keys.service';

/**
 * Accepts either a user access token (JWT) or, since Phase 7, a tenant API
 * key ("Bearer ka_live_…"). An API key acts as the user who created it, but
 * only with the permissions chosen for the key. SCIM tokens (ka_scim_…) are
 * rejected here — they only work on /scim/v2.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly apiKeys: ApiKeysService) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    if (token?.startsWith('ka_')) {
      if (!token.startsWith('ka_live_')) throw new UnauthorizedException('This key cannot be used here');
      req.user = await this.apiKeys.authenticate(token, 'API');
      return true;
    }
    return (await super.canActivate(context)) as boolean;
  }
}
