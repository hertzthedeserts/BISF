import { Body, Controller, Get, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequirePermissions } from '../common/decorators/roles.decorator';
import { CurrentUser, RequestUser } from '../common/decorators/current-user.decorator';
import { InvoicesService } from './invoices.service';
import { CreateAdjustmentDto, CreateInvoiceDto } from './dto/invoice.dto';
import { renderInvoicePdf } from './invoice-pdf';

@ApiTags('invoices')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly svc: InvoicesService) {}

  @ApiOperation({ summary: 'Create a DRAFT invoice. VAT is calculated server-side.' })
  @RequirePermissions('invoices:create')
  @Post()
  create(@CurrentUser() u: RequestUser, @Body() dto: CreateInvoiceDto) {
    return this.svc.createInvoice(u.tenantId, u.userId, dto);
  }

  @ApiOperation({ summary: 'List documents (filter by type/status)' })
  @RequirePermissions('invoices:read')
  @Get()
  list(
    @CurrentUser() u: RequestUser,
    @Query('type') type?: 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE',
    @Query('status') status?: 'DRAFT' | 'ISSUED',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.svc.list(u.tenantId, {
      type, status, limit: limit ? Number(limit) : undefined, offset: offset ? Number(offset) : undefined,
    });
  }

  @ApiOperation({ summary: 'Get a document with its lines and per-line VAT explanation' })
  @RequirePermissions('invoices:read')
  @Get(':id')
  findOne(@CurrentUser() u: RequestUser, @Param('id') id: string) {
    return this.svc.findOne(u.tenantId, id);
  }

  @ApiOperation({ summary: 'Issue a draft: assigns the number and makes it immutable' })
  @RequirePermissions('invoices:issue')
  @Post(':id/issue')
  issue(@CurrentUser() u: RequestUser, @Param('id') id: string) {
    return this.svc.issue(u.tenantId, u.userId, id);
  }

  @ApiOperation({ summary: 'Create a DRAFT credit note against an issued invoice' })
  @RequirePermissions('invoices:create')
  @Post(':id/credit-notes')
  creditNote(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: CreateAdjustmentDto) {
    return this.svc.createAdjustment(u.tenantId, u.userId, id, 'CREDIT_NOTE', dto);
  }

  @ApiOperation({ summary: 'Create a DRAFT debit note against an issued invoice' })
  @RequirePermissions('invoices:create')
  @Post(':id/debit-notes')
  debitNote(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() dto: CreateAdjustmentDto) {
    return this.svc.createAdjustment(u.tenantId, u.userId, id, 'DEBIT_NOTE', dto);
  }

  @ApiOperation({ summary: 'Download the document as a PDF' })
  @RequirePermissions('invoices:read')
  @Get(':id/pdf')
  async pdf(@CurrentUser() u: RequestUser, @Param('id') id: string, @Res() res: Response) {
    const doc = await this.svc.findOne(u.tenantId, id);
    const buf = await renderInvoicePdf(doc, await this.svc.seller(u.tenantId));
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${doc.number ?? 'draft'}.pdf"`,
    });
    res.send(buf);
  }
}
