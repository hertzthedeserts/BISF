import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequirePermissions } from '../common/decorators/roles.decorator';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { EtimsService } from './etims.service';
import { UpsertDeviceDto } from './dto/etims.dto';

@ApiTags('etims')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('etims')
export class EtimsController {
  constructor(private readonly svc: EtimsService) {}

  @ApiOperation({ summary: "The tenant's eTIMS device and which modes this server supports" })
  @RequirePermissions('etims:read')
  @Get('device')
  device(@CurrentUser() u: RequestUser) {
    return this.svc.getDevice(u.tenantId);
  }

  @ApiOperation({ summary: 'Create or change the eTIMS device. Changing its identity requires initializing again.' })
  @RequirePermissions('etims:manage')
  @Put('device')
  upsert(@CurrentUser() u: RequestUser, @Body() dto: UpsertDeviceDto) {
    return this.svc.upsertDevice(u.tenantId, u.userId, dto);
  }

  @ApiOperation({ summary: 'Initialize the device with the control unit (KRA or simulator). Documents issued afterwards are submitted.' })
  @RequirePermissions('etims:manage')
  @Post('device/initialize')
  initialize(@CurrentUser() u: RequestUser) {
    return this.svc.initializeDevice(u.tenantId, u.userId);
  }

  @ApiOperation({ summary: 'List eTIMS submissions (filter by status)' })
  @RequirePermissions('etims:read')
  @Get('submissions')
  list(
    @CurrentUser() u: RequestUser,
    @Query('status') status?: 'PENDING' | 'SUBMITTED' | 'FAILED',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.svc.listSubmissions(u.tenantId, {
      status, limit: limit ? Number(limit) : undefined, offset: offset ? Number(offset) : undefined,
    });
  }

  @ApiOperation({ summary: "One document's submission, including the exact payload sent and KRA's response" })
  @RequirePermissions('etims:read')
  @Get('submissions/:invoiceId')
  one(@CurrentUser() u: RequestUser, @Param('invoiceId', ParseUUIDPipe) invoiceId: string) {
    return this.svc.getSubmission(u.tenantId, invoiceId);
  }

  @ApiOperation({ summary: 'Retry a FAILED submission now' })
  @RequirePermissions('etims:manage')
  @Post('submissions/:invoiceId/retry')
  retry(@CurrentUser() u: RequestUser, @Param('invoiceId', ParseUUIDPipe) invoiceId: string) {
    return this.svc.retry(u.tenantId, u.userId, invoiceId);
  }
}
