import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequirePermissions } from '../common/decorators/roles.decorator';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @ApiOperation({ summary: "List users in the caller's own tenant. Requires users:manage." })
  @RequirePermissions('users:manage')
  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.usersService.listForTenant(user.tenantId);
  }

  @ApiOperation({ summary: 'Fetch one user, scoped to the caller\'s tenant (404 if the id belongs to another tenant).' })
  @RequirePermissions('users:manage')
  @Get(':id')
  findOne(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    // tenantId comes from the AUTHENTICATED CALLER, never from the
    // request body/params — this is what makes cross-tenant ID
    // guessing (IDOR) fail. See test/tenant-isolation.e2e-spec.ts.
    return this.usersService.findOneInTenant(user.tenantId, id);
  }
}
