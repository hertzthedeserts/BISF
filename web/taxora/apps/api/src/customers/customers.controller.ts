import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequirePermissions } from '../common/decorators/roles.decorator';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { CustomersService } from './customers.service';
import { CreateCustomerDto } from './customers.dto';

@ApiTags('customers')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('customers')
export class CustomersController {
  constructor(private readonly svc: CustomersService) {}

  @ApiOperation({ summary: 'Create a customer' })
  @RequirePermissions('customers:manage')
  @Post()
  create(@CurrentUser() u: RequestUser, @Body() dto: CreateCustomerDto) {
    return this.svc.create(u.tenantId, u.userId, dto);
  }

  @ApiOperation({ summary: 'List customers in your tenant' })
  @RequirePermissions('customers:manage')
  @Get()
  list(@CurrentUser() u: RequestUser) {
    return this.svc.list(u.tenantId);
  }

  @ApiOperation({ summary: 'Get one customer (404 if it belongs to another tenant)' })
  @RequirePermissions('customers:manage')
  @Get(':id')
  findOne(@CurrentUser() u: RequestUser, @Param('id') id: string) {
    return this.svc.findOne(u.tenantId, id);
  }
}
