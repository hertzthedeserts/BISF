import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EtimsService, ETIMS_PUBLIC_SELECT } from '../etims/etims.service';
import { ReconciliationService } from '../reconciliation/reconciliation.service';
import { BillingService } from '../billing/billing.service';
import { CreateAdjustmentDto, CreateInvoiceDto, InvoiceLineDto } from './dto/invoice.dto';
import { calculateDocument, LineInput, TaxCalculationError, TaxRuleInput } from './tax-engine';

type DocType = 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
const PREFIX: Record<DocType, string> = { INVOICE: 'INV', CREDIT_NOTE: 'CN', DEBIT_NOTE: 'DN' };

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly etims: EtimsService,
    private readonly payments: ReconciliationService,
    private readonly billing: BillingService,
  ) {}

  /** Phase 4: adds amountPaid / creditedAmount / balance / paymentStatus (null for drafts and credit notes). */
  private async withBalances<T extends { id: string; type: string; status: string; total: unknown }>(tenantId: string, docs: T[]) {
    const bal = await this.payments.balances(tenantId, docs);
    return docs.map((x) => ({
      ...x,
      ...(bal.get(x.id) ?? { amountPaid: null, creditedAmount: null, balance: null, paymentStatus: null }),
    }));
  }

  // ---- create -------------------------------------------------------------

  async createInvoice(tenantId: string, userId: string, dto: CreateInvoiceDto) {
    const customer = await this.prisma.customer.findFirst({ where: { id: dto.customerId, tenantId } });
    if (!customer) throw new NotFoundException('Customer not found');
    return this.createDraft({
      tenantId, userId, type: 'INVOICE', customerId: customer.id,
      issueDate: dto.issueDate, currency: dto.currency, notes: dto.notes, lines: dto.lines,
    });
  }

  async createAdjustment(
    tenantId: string, userId: string, originalId: string, type: 'CREDIT_NOTE' | 'DEBIT_NOTE', dto: CreateAdjustmentDto,
  ) {
    const original = await this.prisma.invoice.findFirst({ where: { id: originalId, tenantId } });
    if (!original) throw new NotFoundException('Invoice not found');
    if (original.type !== 'INVOICE') throw new BadRequestException('Only an invoice can be adjusted');
    if (original.status !== 'ISSUED') throw new BadRequestException('Only an issued invoice can be adjusted');

    return this.createDraft({
      tenantId, userId, type, customerId: original.customerId, originalInvoiceId: original.id,
      originalTotal: new Decimal(original.total.toString()),
      issueDate: dto.issueDate, currency: original.currency, notes: dto.notes, lines: dto.lines,
    });
  }

  private async createDraft(p: {
    tenantId: string; userId: string; type: DocType; customerId: string;
    originalInvoiceId?: string; originalTotal?: Decimal;
    issueDate?: string; currency?: string; notes?: string; lines: InvoiceLineDto[];
  }) {
    const issueDate = p.issueDate ? new Date(p.issueDate) : new Date();
    const inputs = await this.resolveLines(p.tenantId, p.lines);

    const rules = (await this.prisma.taxRule.findMany()).map(
      (r: any): TaxRuleInput => ({
        id: r.id, category: r.category, rate: r.rate.toString(),
        effectiveFrom: r.effectiveFrom, effectiveUntil: r.effectiveUntil, status: r.status,
      }),
    );

    let calc;
    try {
      calc = calculateDocument(inputs.map((i) => i.line), rules, issueDate);
    } catch (e) {
      if (e instanceof TaxCalculationError) throw new BadRequestException(e.message);
      throw e;
    }

    // A credit note may never take back more than the invoice was worth.
    if (p.type === 'CREDIT_NOTE' && p.originalInvoiceId && p.originalTotal) {
      const existing = await this.prisma.invoice.aggregate({
        where: { tenantId: p.tenantId, originalInvoiceId: p.originalInvoiceId, type: 'CREDIT_NOTE' },
        _sum: { total: true },
      });
      const already = new Decimal(existing._sum.total?.toString() ?? '0');
      if (already.plus(calc.totals.total).gt(p.originalTotal)) {
        throw new BadRequestException('Credit notes would exceed the original invoice total');
      }
    }

    const doc = await this.prisma.invoice.create({
      data: {
        tenantId: p.tenantId, type: p.type, status: 'DRAFT',
        customerId: p.customerId, originalInvoiceId: p.originalInvoiceId,
        issueDate, currency: p.currency ?? 'KES', notes: p.notes, createdById: p.userId,
        subtotal: calc.totals.subtotal, discountTotal: calc.totals.discountTotal,
        taxTotal: calc.totals.taxTotal, total: calc.totals.total,
        lines: {
          create: calc.lines.map((l, i) => ({
            tenantId: p.tenantId, productId: inputs[i].productId,
            description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount,
            taxCategory: l.taxCategory, taxRuleId: l.taxRuleId, taxRate: l.taxRate,
            netAmount: l.netAmount, taxAmount: l.taxAmount, grossAmount: l.grossAmount,
            explanation: l.explanation,
          })),
        },
      },
      include: { lines: true },
    });

    await this.audit.record({
      tenantId: p.tenantId, userId: p.userId, action: `${p.type}_CREATED`,
      resourceType: 'Invoice', resourceId: doc.id, newState: { total: calc.totals.total, status: 'DRAFT' },
    });
    return doc;
  }

  private async resolveLines(tenantId: string, lines: InvoiceLineDto[]) {
    const out: { line: LineInput; productId?: string }[] = [];
    for (const l of lines) {
      let description = l.description, unitPrice = l.unitPrice, taxCategory = l.taxCategory;
      if (l.productId) {
        const product = await this.prisma.product.findFirst({ where: { id: l.productId, tenantId } });
        if (!product) throw new NotFoundException('Product not found');
        description ??= product.name;
        unitPrice ??= product.unitPrice.toString();
        taxCategory ??= product.taxCategory;
      }
      if (!description || unitPrice === undefined || !taxCategory) {
        throw new BadRequestException('Each line needs description, unitPrice and taxCategory (or a productId)');
      }
      out.push({
        productId: l.productId,
        line: { description, quantity: l.quantity, unitPrice, discount: l.discount, taxCategory },
      });
    }
    return out;
  }

  // ---- issue (the point of no return) -------------------------------------

  async issue(tenantId: string, userId: string, id: string) {
    const doc = await this.prisma.invoice.findFirst({ where: { id, tenantId } });
    if (!doc) throw new NotFoundException('Document not found');
    if (doc.status !== 'DRAFT') throw new ConflictException('Document is already issued and cannot change');
    // Phase 6: subscription in good standing and monthly document limit not reached (402 otherwise).
    await this.billing.assertCan(tenantId, 'ISSUE_DOCUMENT');

    const issued = await this.prisma.$transaction(async (tx: any) => {
      // Atomic per-tenant counter: concurrent issues can never share a number.
      const seq = await tx.documentSequence.upsert({
        where: { tenantId_type: { tenantId, type: doc.type } },
        create: { tenantId, type: doc.type, lastNumber: 1 },
        update: { lastNumber: { increment: 1 } },
      });
      const number = `${PREFIX[doc.type as DocType]}-${String(seq.lastNumber).padStart(6, '0')}`;

      // Guarded update: only succeeds if it is STILL a draft.
      const res = await tx.invoice.updateMany({
        where: { id, tenantId, status: 'DRAFT' },
        data: { status: 'ISSUED', number, issuedAt: new Date() },
      });
      if (res.count !== 1) throw new ConflictException('Document is already issued');

      // Phase 3: queue for eTIMS in the SAME transaction, so a document can
      // never end up issued but never submitted.
      const submissionId = await this.etims.enqueueInTx(tx, tenantId, id);
      return { number, submissionId };
    });

    await this.audit.record({
      tenantId, userId, action: `${doc.type}_ISSUED`, resourceType: 'Invoice', resourceId: id,
      previousState: { status: 'DRAFT' }, newState: { status: 'ISSUED', number: issued.number },
    });

    // First attempt right away so the response usually carries the KRA
    // receipt. If eTIMS is down, the document is still issued; the worker retries.
    if (issued.submissionId) await this.etims.processSubmission(issued.submissionId);

    return this.prisma.invoice.findFirst({
      where: { id, tenantId }, include: { lines: true, etimsSubmission: { select: ETIMS_PUBLIC_SELECT } },
    });
  }

  // ---- read ---------------------------------------------------------------

  async findOne(tenantId: string, id: string) {
    const doc = await this.prisma.invoice.findFirst({
      where: { id, tenantId },
      include: { lines: true, customer: true, etimsSubmission: { select: ETIMS_PUBLIC_SELECT } },
    });
    if (!doc) throw new NotFoundException('Document not found');
    const [withBal] = await this.withBalances(tenantId, [doc]);
    return { ...withBal, payments: await this.payments.allocationsFor(tenantId, id) };
  }

  async list(tenantId: string, q: { type?: DocType; status?: 'DRAFT' | 'ISSUED'; limit?: number; offset?: number }) {
    const docs = await this.prisma.invoice.findMany({
      where: { tenantId, ...(q.type && { type: q.type }), ...(q.status && { status: q.status }) },
      orderBy: { createdAt: 'desc' },
      take: Math.min(q.limit ?? 50, 100),
      skip: q.offset ?? 0,
    });
    return this.withBalances(tenantId, docs);
  }

  async seller(tenantId: string): Promise<{ name: string; kraPin: string | null }> {
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    return { name: t?.name ?? '', kraPin: await this.etims.sellerKraPin(tenantId) };
  }
}
