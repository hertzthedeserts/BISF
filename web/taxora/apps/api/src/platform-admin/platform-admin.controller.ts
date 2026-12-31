import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsEmail, IsIn, IsNotEmpty, IsString, Length } from 'class-validator';
import type { Request } from 'express';
import { PlatformAdminContext, PlatformAdminGuard } from './platform-admin.guard';
import { PlatformAdminService } from './platform-admin.service';

class AdminLoginDto {
  @ApiProperty() @IsEmail() email: string;
  @ApiProperty() @IsString() @IsNotEmpty() @Length(1, 200) password: string;
}
class SuspendDto {
  @ApiProperty({ example: 'Unpaid for 60 days' }) @IsString() @IsNotEmpty() @Length(3, 300) reason: string;
}
class MarkPaidDto {
  @ApiProperty({ enum: ['MPESA', 'BANK', 'OTHER'] }) @IsIn(['MPESA', 'BANK', 'OTHER']) method: 'MPESA' | 'BANK' | 'OTHER';
  @ApiProperty({ example: 'SKD1ABC234' }) @IsString() @IsNotEmpty() @Length(2, 100) reference: string;
}

const admin = (req: Request) => (req as any).platformAdmin as PlatformAdminContext;

@ApiTags('platform-admin')
@Controller('admin')
export class PlatformAdminController {
  constructor(private readonly svc: PlatformAdminService) {}

  @ApiOperation({ summary: 'Platform admin login (separate from tenant users)' })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('auth/login')
  login(@Body() dto: AdminLoginDto, @Req() req: Request) {
    return this.svc.login(dto.email, dto.password, req.ip);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(PlatformAdminGuard)
  @Get('tenants')
  tenants(@Query('search') search?: string) {
    return this.svc.listTenants(search);
  }

  @ApiOperation({ summary: 'Tenant metadata, subscription, platform invoices and counts — never business data' })
  @ApiBearerAuth('access-token')
  @UseGuards(PlatformAdminGuard)
  @Get('tenants/:id')
  tenant(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.tenantDetail(admin(req).id, id);
  }

  @ApiOperation({ summary: 'Suspend: ends all sessions; the tenant can no longer sign in or use the API' })
  @ApiBearerAuth('access-token')
  @UseGuards(PlatformAdminGuard)
  @Post('tenants/:id/suspend')
  suspend(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SuspendDto) {
    return this.svc.suspend(admin(req).id, id, dto.reason, req.ip);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(PlatformAdminGuard)
  @Post('tenants/:id/reactivate')
  reactivate(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.reactivate(admin(req).id, id, req.ip);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(PlatformAdminGuard)
  @Get('billing-invoices')
  invoices(@Query('status') status?: 'OPEN' | 'PAID' | 'VOID') {
    return this.svc.listBillingInvoices(status);
  }

  @ApiOperation({ summary: 'Record that a tenant paid a platform invoice (M-Pesa / bank)' })
  @ApiBearerAuth('access-token')
  @UseGuards(PlatformAdminGuard)
  @Post('billing-invoices/:id/mark-paid')
  markPaid(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MarkPaidDto) {
    return this.svc.markInvoicePaid(admin(req).id, id, dto.method, dto.reference.trim(), req.ip);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(PlatformAdminGuard)
  @Get('audit')
  audit(@Query('tenantId') tenantId?: string) {
    return this.svc.auditLog(tenantId);
  }
}
