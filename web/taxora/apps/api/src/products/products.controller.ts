import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequirePermissions } from '../common/decorators/roles.decorator';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { ProductsService } from './products.service';
import { CreateProductDto } from './products.dto';

@ApiTags('products')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('products')
export class ProductsController {
  constructor(private readonly svc: ProductsService) {}

  @ApiOperation({ summary: 'Create a product / service' })
  @RequirePermissions('products:manage')
  @Post()
  create(@CurrentUser() u: RequestUser, @Body() dto: CreateProductDto) {
    return this.svc.create(u.tenantId, u.userId, dto);
  }

  @ApiOperation({ summary: 'List products in your tenant' })
  @RequirePermissions('products:manage')
  @Get()
  list(@CurrentUser() u: RequestUser) {
    return this.svc.list(u.tenantId);
  }

  @ApiOperation({ summary: 'Get one product (404 if it belongs to another tenant)' })
  @RequirePermissions('products:manage')
  @Get(':id')
  findOne(@CurrentUser() u: RequestUser, @Param('id') id: string) {
    return this.svc.findOne(u.tenantId, id);
  }
}
