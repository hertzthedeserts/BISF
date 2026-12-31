import {
  Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequirePermissions } from '../common/decorators/roles.decorator';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { ReconciliationService } from './reconciliation.service';
import { AllocateDto, CreateAccountDto, IgnoreLineDto } from './dto/reconciliation.dto';

type LineStatus = 'UNMATCHED' | 'PARTIAL' | 'MATCHED' | 'IGNORED';

@ApiTags('payments')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('payments')
export class ReconciliationController {
  constructor(private readonly svc: ReconciliationService) {}

  @ApiOperation({ summary: 'Payment accounts (M-Pesa paybills/tills, bank accounts)' })
  @RequirePermissions('payments:read')
  @Get('accounts')
  accounts(@CurrentUser() u: RequestUser) {
    return this.svc.listAccounts(u.tenantId);
  }

  @ApiOperation({ summary: 'Add a payment account' })
  @RequirePermissions('payments:reconcile')
  @Post('accounts')
  createAccount(@CurrentUser() u: RequestUser, @Body() dto: CreateAccountDto) {
    return this.svc.createAccount(u.tenantId, u.userId, dto);
  }

  @ApiOperation({ summary: 'Import a statement CSV (M-Pesa or bank, per the account). Re-imports are de-duplicated; payer-named invoices are matched automatically.' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @RequirePermissions('payments:reconcile')
  @Post('accounts/:id/imports')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  importStatement(
    @CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.svc.importStatement(u.tenantId, u.userId, id, file);
  }

  @ApiOperation({ summary: 'Recent statement imports' })
  @RequirePermissions('payments:read')
  @Get('imports')
  imports(@CurrentUser() u: RequestUser) {
    return this.svc.listImports(u.tenantId);
  }

  @ApiOperation({ summary: 'Statement lines with allocations, and match suggestions for unallocated money' })
  @RequirePermissions('payments:read')
  @Get('lines')
  lines(
    @CurrentUser() u: RequestUser,
    @Query('status') status?: LineStatus,
    @Query('accountId') accountId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.svc.listLines(u.tenantId, {
      status, accountId, limit: limit ? Number(limit) : undefined, offset: offset ? Number(offset) : undefined,
    });
  }

  @ApiOperation({ summary: 'Apply (part of) a statement line to an issued invoice or debit note' })
  @RequirePermissions('payments:reconcile')
  @Post('lines/:id/allocations')
  allocate(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AllocateDto) {
    const note = dto.source === 'SUGGESTION' ? 'Accepted suggestion' : 'Allocated manually';
    return this.svc.allocate(u.tenantId, u.userId, id, dto.invoiceId, dto.amount, 'MANUAL', note);
  }

  @ApiOperation({ summary: 'Remove an allocation (the payment becomes unallocated again)' })
  @RequirePermissions('payments:reconcile')
  @Delete('allocations/:id')
  unallocate(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.unallocate(u.tenantId, u.userId, id);
  }

  @ApiOperation({ summary: 'Mark a line as not a customer payment' })
  @RequirePermissions('payments:reconcile')
  @Post('lines/:id/ignore')
  ignore(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IgnoreLineDto) {
    return this.svc.ignore(u.tenantId, u.userId, id, dto.reason);
  }

  @ApiOperation({ summary: 'Undo ignore' })
  @RequirePermissions('payments:reconcile')
  @Post('lines/:id/unignore')
  unignore(@CurrentUser() u: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.unignore(u.tenantId, u.userId, id);
  }

  @ApiOperation({ summary: 'Issued invoices / debit notes with money still owing' })
  @RequirePermissions('payments:read')
  @Get('open-documents')
  async openDocuments(@CurrentUser() u: RequestUser) {
    return (await this.svc.openDocuments(u.tenantId)).map(({ customer, ...rest }) => rest);
  }

  @ApiOperation({ summary: 'Counts and totals for the reconciliation dashboard' })
  @RequirePermissions('payments:read')
  @Get('summary')
  summary(@CurrentUser() u: RequestUser) {
    return this.svc.summary(u.tenantId);
  }
}
