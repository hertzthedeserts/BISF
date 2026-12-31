import {
  Body, CanActivate, Controller, Delete, ExecutionContext, Get, Header, HttpCode, Injectable, Param, Patch, Post, Put, Query, Req, UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { PrismaService } from '../prisma/prisma.service';
import { scimError, ScimService, USER_SCHEMA } from './scim.service';

/** Only SCIM tokens (Bearer ka_scim_…) of an active tenant. */
@Injectable()
export class ScimGuard implements CanActivate {
  constructor(private readonly keys: ApiKeysService, private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const h: string | undefined = req.headers?.authorization;
    const token = h?.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!token.startsWith('ka_scim_')) throw scimError(401, 'A SCIM token is required');
    let who;
    try { who = await this.keys.authenticate(token, 'SCIM'); } catch { throw scimError(401, 'Invalid or revoked SCIM token'); }
    const tenant = await this.prisma.tenant.findUnique({ where: { id: who.tenantId }, select: { status: true } });
    if (tenant?.status !== 'ACTIVE') throw scimError(403, 'This business account is suspended');
    req.scim = { tenantId: who.tenantId, actorId: who.userId };
    return true;
  }
}

const ctx = (req: Request) => (req as any).scim as { tenantId: string; actorId: string };
/** Absolute URL of the SCIM root as the caller reached it, for meta.location links. */
const base = (req: Request) => {
  const i = req.originalUrl.indexOf('/scim/v2');
  return `${req.protocol}://${req.get('host')}${req.originalUrl.slice(0, i + '/scim/v2'.length)}`;
};

/**
 * SCIM base URL to give the identity provider: https://<api host>/api/v1/scim/v2
 * Bodies are accepted as application/scim+json or application/json (see main.ts).
 */
@ApiExcludeController()
@UseGuards(ScimGuard)
@Controller('scim/v2')
export class ScimController {
  constructor(private readonly svc: ScimService) {}

  @Get('ServiceProviderConfig')
  @Header('Content-Type', 'application/scim+json')
  config() {
    return {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
      patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 }, changePassword: { supported: false }, sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'SCIM token created under Settings → Integrations' }],
    };
  }

  @Get('Schemas')
  @Header('Content-Type', 'application/scim+json')
  schemas() {
    return { schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'], totalResults: 1, Resources: [{ id: USER_SCHEMA, name: 'User' }] };
  }

  @Get('Users')
  @Header('Content-Type', 'application/scim+json')
  list(@Req() req: Request, @Query('filter') filter?: string, @Query('startIndex') startIndex?: string, @Query('count') count?: string) {
    return this.svc.list(ctx(req).tenantId, base(req), filter, startIndex ? Number(startIndex) || 1 : 1, count ? Number(count) || 100 : 100);
  }

  @Get('Users/:id')
  @Header('Content-Type', 'application/scim+json')
  get(@Req() req: Request, @Param('id') id: string) {
    return this.svc.get(ctx(req).tenantId, id, base(req));
  }

  @Post('Users')
  @HttpCode(201)
  @Header('Content-Type', 'application/scim+json')
  create(@Req() req: Request, @Body() body: any) {
    return this.svc.create(ctx(req).tenantId, ctx(req).actorId, body, base(req));
  }

  @Put('Users/:id')
  @Header('Content-Type', 'application/scim+json')
  replace(@Req() req: Request, @Param('id') id: string, @Body() body: any) {
    return this.svc.replace(ctx(req).tenantId, ctx(req).actorId, id, body, base(req));
  }

  @Patch('Users/:id')
  @Header('Content-Type', 'application/scim+json')
  patch(@Req() req: Request, @Param('id') id: string, @Body() body: any) {
    return this.svc.patch(ctx(req).tenantId, ctx(req).actorId, id, body, base(req));
  }

  @Delete('Users/:id')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('id') id: string) {
    await this.svc.remove(ctx(req).tenantId, ctx(req).actorId, id);
  }
}
