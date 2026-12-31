import {
  Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequirePermissions } from '../common/decorators/roles.decorator';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { PermitsService } from './permits.service';
import { PermitStatus } from './permits-domain';
import { CreateLocationDto, CreatePermitDto, RenewPermitDto, UpdateLocationDto, UpdatePermitDto } from './dto/permits.dto';

@ApiTags('permits')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('permits')
export class PermitsController {
  constructor(private readonly svc: PermitsService) {}

  @ApiOperation({ summary: "Kenya's 47 counties" })
  @RequirePermissions('permits:read')
  @Get('counties')
  counties() {
    return this.svc.counties();
  }

  @ApiOperation({ summary: 'Business locations' })
  @RequirePermissions('permits:read')
  @Get('locations')
  locations(@CurrentUser() u: RequestUser) {
    return this.svc.listLocations(u.tenantId);
  }

  @RequirePermissions('permits:manage')
  @Post('locations')
  createLocation(@CurrentUser() u: RequestUser, @Body() dto: CreateLocationDto) {
    return this.svc.createLocation(u.tenantId, u.userId, dto);
  }

  @RequirePermissions('permits:manage')
  @Patch('locations/:id')
  updateLocation(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLocationDto) {
    return this.svc.updateLocation(u.tenantId, u.userId, id, dto);
  }

  @ApiOperation({ summary: 'Counts by status, fees paid this year, and permits needing action' })
  @RequirePermissions('permits:read')
  @Get('summary')
  summary(@CurrentUser() u: RequestUser) {
    return this.svc.summary(u.tenantId);
  }

  @ApiOperation({ summary: 'Permits with derived status (PENDING, ACTIVE, EXPIRING, EXPIRED, RENEWED)' })
  @RequirePermissions('permits:read')
  @Get()
  list(@CurrentUser() u: RequestUser, @Query('status') status?: PermitStatus, @Query('locationId') locationId?: string) {
    return this.svc.listPermits(u.tenantId, { status, locationId });
  }

  @RequirePermissions('permits:manage')
  @Post()
  create(@CurrentUser() u: RequestUser, @Body() dto: CreatePermitDto) {
    return this.svc.createPermit(u.tenantId, u.userId, dto);
  }

  @RequirePermissions('permits:read')
  @Get(':id')
  one(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getPermit(u.tenantId, id);
  }

  @RequirePermissions('permits:manage')
  @Patch(':id')
  update(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePermitDto) {
    return this.svc.updatePermit(u.tenantId, u.userId, id, dto);
  }

  @ApiOperation({ summary: 'Record the renewed permit; the old one becomes RENEWED' })
  @RequirePermissions('permits:manage')
  @Post(':id/renew')
  renew(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RenewPermitDto) {
    return this.svc.renewPermit(u.tenantId, u.userId, id, dto);
  }

  @ApiOperation({ summary: 'Attach a scan (PDF, PNG or JPEG, max 5 MB)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @RequirePermissions('permits:manage')
  @Post(':id/documents')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  addDocument(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    return this.svc.addDocument(u.tenantId, u.userId, id, file);
  }

  @RequirePermissions('permits:read')
  @Get(':id/documents/:docId')
  async document(
    @CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('docId', ParseUUIDPipe) docId: string, @Res() res: Response,
  ) {
    const doc = await this.svc.getDocument(u.tenantId, id, docId);
    res.set({
      'Content-Type': doc.mimeType, // the type we detected, never the uploader's claim
      'Content-Disposition': `attachment; filename="${doc.fileName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    });
    res.send(Buffer.from(doc.data));
  }

  @RequirePermissions('permits:manage')
  @Delete(':id/documents/:docId')
  deleteDocument(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('docId', ParseUUIDPipe) docId: string) {
    return this.svc.deleteDocument(u.tenantId, u.userId, id, docId);
  }
}
