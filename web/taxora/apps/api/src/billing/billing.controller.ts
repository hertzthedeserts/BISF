import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequirePermissions } from '../common/decorators/roles.decorator';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { BillingService } from './billing.service';

class ChangePlanDto {
  @ApiProperty({ example: 'GROWTH' })
  @Matches(/^[A-Z_]{2,30}$/, { message: 'planCode must be like GROWTH' }) planCode: string;
}

@ApiTags('billing')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('billing')
export class BillingController {
  constructor(private readonly svc: BillingService) {}

  @ApiOperation({ summary: 'Available plans with limits and prices (KES, VAT-exclusive)' })
  @RequirePermissions('billing:read')
  @Get('plans')
  plans() {
    return this.svc.plans();
  }

  @ApiOperation({ summary: 'Current subscription, usage against limits, open platform invoices' })
  @RequirePermissions('billing:read')
  @Get()
  overview(@CurrentUser() u: RequestUser) {
    return this.svc.overview(u.tenantId);
  }

  @ApiOperation({ summary: 'Change plan: immediate during trial or after cancellation, otherwise at the next period' })
  @RequirePermissions('billing:manage')
  @Post('subscription/plan')
  changePlan(@CurrentUser() u: RequestUser, @Body() dto: ChangePlanDto) {
    return this.svc.changePlan(u.tenantId, u.userId, dto.planCode);
  }

  @ApiOperation({ summary: 'Cancel at the end of the trial / current period' })
  @RequirePermissions('billing:manage')
  @Post('subscription/cancel')
  cancel(@CurrentUser() u: RequestUser) {
    return this.svc.cancel(u.tenantId, u.userId);
  }

  @ApiOperation({ summary: 'Undo a scheduled cancellation' })
  @RequirePermissions('billing:manage')
  @Post('subscription/resume')
  resume(@CurrentUser() u: RequestUser) {
    return this.svc.resume(u.tenantId, u.userId);
  }

  @ApiOperation({ summary: 'Platform invoices for this tenant' })
  @RequirePermissions('billing:read')
  @Get('invoices')
  invoices(@CurrentUser() u: RequestUser) {
    return this.svc.listInvoices(u.tenantId);
  }

  @ApiOperation({ summary: 'Development only (BILLING_SIMULATED_PAYMENTS=true): pay a platform invoice without real money' })
  @RequirePermissions('billing:manage')
  @Post('invoices/:id/simulate-payment')
  pay(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.simulatePayment(u.tenantId, u.userId, id);
  }
}
