import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { TenantsService } from './tenants.service';

@ApiTags('tenants')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  // "me" — the caller's own tenant. There is intentionally no
  // GET /tenants/:id — cross-tenant tenant lookups are a platform-admin
  // concern that belongs in a separate, more tightly guarded admin API
  // (Phase 7), not the regular tenant-facing API surface.
  @ApiOperation({ summary: "Get the caller's own tenant, derived from the JWT (never from a URL param)." })
  @Get('me')
  getMine(@CurrentUser() user: RequestUser) {
    return this.tenantsService.getOwnTenant(user.tenantId);
  }
}
