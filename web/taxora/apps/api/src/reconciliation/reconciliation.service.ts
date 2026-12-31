import { createHash } from 'crypto';
import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException,
} from '@nestjs/common';
import Decimal from 'decimal.js';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { autoAllocations, OpenDoc, PaymentLine, Proposal, suggest } from './matcher';
import { normalizePhone, parseBankStatement, parseMpesaStatement, ParseResult, StatementParseError } from './statement-parsers';
import { CreateAccountDto } from './dto/reconciliation.dto';
import { BillingService } from '../billing/billing.service';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

export type PaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'CREDITED';

export interface DocBalance {
  amountPaid: string;
  creditedAmount: string;
  balance: string; // negative = the customer is in credit
  paymentStatus: PaymentStatus;
}

const d = (v: { toString(): string } | null | undefined) => new Decimal(v?.toString() ?? '0');

function lineStatus(amount: Decimal, allocated: Decimal): 'UNMATCHED' | 'PARTIAL' | 'MATCHED' {
  if (allocated.lte(0)) return 'UNMATCHED';
  return allocated.gte(amount) ? 'MATCHED' : 'PARTIAL';
}

@Injectable()
export class ReconciliationService {
  private readonly log = new Logger('Reconciliation');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
  ) {}

  // ---- balances (also used by InvoicesService) -------------------------------

  /**
   * Paid / credited / balance for issued invoices and debit notes. Always
   * computed from allocations and issued credit notes, never stored, so it
   * can't drift from the records it's derived from.
   */
  async balances(tenantId: string, docs: { id: string; type: string; status: string; total: unknown }[], db: any = this.prisma) {
    const payable = docs.filter((x) => x.status === 'ISSUED' && (x.type === 'INVOICE' || x.type === 'DEBIT_NOTE'));
    const out = new Map<string, DocBalance>();
    if (!payable.length) return out;
    const ids = payable.map((x) => x.id);

    const [paid, credited] = await Promise.all([
      db.paymentAllocation.groupBy({ by: ['invoiceId'], where: { tenantId, invoiceId: { in: ids } }, _sum: { amount: true } }),
      db.invoice.groupBy({
        by: ['originalInvoiceId'],
        where: { tenantId, type: 'CREDIT_NOTE', status: 'ISSUED', originalInvoiceId: { in: ids } },
        _sum: { total: true },
      }),
    ]);
    const paidBy = new Map<string, Decimal>(paid.map((p: any) => [p.invoiceId, d(p._sum.amount)]));
    const creditedBy = new Map<string, Decimal>(credited.map((c: any) => [c.originalInvoiceId, d(c._sum.total)]));

    for (const doc of payable) {
      const p = paidBy.get(doc.id) ?? new Decimal(0);
      const c = creditedBy.get(doc.id) ?? new Decimal(0);
      const balance = d(doc.total as any).minus(p).minus(c);
      const paymentStatus: PaymentStatus = balance.gt(0)
        ? (p.gt(0) ? 'PARTIALLY_PAID' : 'UNPAID')
        : (p.gt(0) ? 'PAID' : 'CREDITED');
      out.set(doc.id, { amountPaid: p.toFixed(2), creditedAmount: c.toFixed(2), balance: balance.toFixed(2), paymentStatus });
    }
    return out;
  }

  /** Issued invoices / debit notes that still have money owing. */
  async openDocuments(tenantId: string, db: any = this.prisma): Promise<(OpenDoc & { customerName: string; type: string; total: string })[]> {
    const docs = await db.invoice.findMany({
      where: { tenantId, status: 'ISSUED', type: { in: ['INVOICE', 'DEBIT_NOTE'] } },
      include: { customer: { select: { name: true, phone: true } } },
      orderBy: { issueDate: 'asc' },
    });
    const bal = await this.balances(tenantId, docs, db);
    return docs
      .filter((x: any) => new Decimal(bal.get(x.id)!.balance).gt(0))
      .map((x: any) => ({
        id: x.id, number: x.number, type: x.type, currency: x.currency, total: d(x.total).toFixed(2),
        balance: bal.get(x.id)!.balance, issueDate: x.issueDate, customerName: x.customer.name,
        customer: { name: x.customer.name, phone: normalizePhone(x.customer.phone) },
      }));
  }

  // ---- accounts ---------------------------------------------------------------

  listAccounts(tenantId: string) {
    return this.prisma.paymentAccount.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
  }

  async createAccount(tenantId: string, userId: string, dto: CreateAccountDto) {
    const exists = await this.prisma.paymentAccount.findFirst({ where: { tenantId, name: dto.name.trim() } });
    if (exists) throw new ConflictException('An account with this name already exists');
    await this.billing.assertCan(tenantId, 'ADD_PAYMENT_ACCOUNT');
    const acc = await this.prisma.paymentAccount.create({
      data: { tenantId, kind: dto.kind, name: dto.name.trim(), identifier: dto.identifier?.trim() || null },
    });
    await this.audit.record({ tenantId, userId, action: 'PAYMENT_ACCOUNT_CREATED', resourceType: 'PaymentAccount', resourceId: acc.id, newState: { kind: acc.kind, name: acc.name } });
    return acc;
  }

  // ---- import ------------------------------------------------------------------

  async importStatement(tenantId: string, userId: string, accountId: string, file?: { originalname: string; buffer: Buffer; size: number }) {
    const account = await this.prisma.paymentAccount.findFirst({ where: { id: accountId, tenantId } });
    if (!account) throw new NotFoundException('Payment account not found');
    if (!account.isActive) throw new BadRequestException('This account is deactivated');
    if (!file?.buffer?.length) throw new BadRequestException('Attach the statement as a CSV file in the "file" field');
    if (file.size > MAX_FILE_BYTES) throw new BadRequestException('Statement files are limited to 5 MB');

    const fileSha256 = createHash('sha256').update(file.buffer).digest('hex');
    const already = await this.prisma.statementImport.findFirst({ where: { accountId, fileSha256 } });
    if (already) throw new ConflictException(`This exact file was already imported on ${already.createdAt.toISOString().slice(0, 10)}`);

    const format = account.kind === 'MPESA' ? 'MPESA_CSV' : 'BANK_CSV';
    let parsed: ParseResult;
    try {
      const text = file.buffer.toString('utf8');
      parsed = format === 'MPESA_CSV' ? parseMpesaStatement(text) : parseBankStatement(text);
    } catch (e) {
      if (e instanceof StatementParseError) throw new BadRequestException(e.message);
      throw e;
    }
    if (parsed.rowCount === 0) throw new BadRequestException('The file has no transactions');

    // Lines already imported from an overlapping statement are skipped.
    const existing = await this.prisma.statementLine.findMany({
      where: { accountId, externalRef: { in: parsed.lines.map((l) => l.externalRef) } },
      select: { externalRef: true },
    });
    const dup = new Set(existing.map((e) => e.externalRef));
    const fresh = parsed.lines.filter((l) => !dup.has(l.externalRef));

    const imp = await this.prisma.$transaction(async (tx: any) => {
      const created = await tx.statementImport.create({
        data: {
          tenantId, accountId, format, fileName: file.originalname.slice(0, 200), fileSha256,
          rowCount: parsed.rowCount, importedCount: fresh.length, duplicateCount: dup.size,
          skippedCount: parsed.skipped.length, createdById: userId,
        },
      });
      if (fresh.length) {
        await tx.statementLine.createMany({
          data: fresh.map((l) => ({ ...l, tenantId, accountId, importId: created.id })),
          skipDuplicates: true, // a concurrent import of an overlapping file
        });
      }
      return created;
    });

    const autoMatched = await this.autoMatchImport(tenantId, imp.id, account.currency);
    const final = await this.prisma.statementImport.update({ where: { id: imp.id }, data: { autoMatchedCount: autoMatched } });

    await this.audit.record({
      tenantId, userId, action: 'STATEMENT_IMPORTED', resourceType: 'StatementImport', resourceId: imp.id,
      newState: { accountId, fileName: final.fileName, imported: final.importedCount, duplicates: final.duplicateCount, autoMatched },
    });
    return { ...final, skipped: parsed.skipped.slice(0, 50) };
  }

  /** Applies payer-named matches for every line of an import. Returns how many lines got an allocation. */
  private async autoMatchImport(tenantId: string, importId: string, currency: string): Promise<number> {
    const lines = await this.prisma.statementLine.findMany({ where: { tenantId, importId, status: 'UNMATCHED' }, orderBy: { transactionDate: 'asc' } });
    if (!lines.length) return 0;
    let docs = await this.openDocuments(tenantId);
    let matched = 0;

    for (const line of lines) {
      const proposals = autoAllocations(this.toPaymentLine(line, currency), docs);
      let any = false;
      for (const p of proposals) {
        try {
          await this.allocate(tenantId, null, line.id, p.invoiceId, p.amount, 'AUTO', p.reasons.join('; '));
          any = true;
        } catch (e) {
          // Balance moved under us (someone allocated manually meanwhile): leave it for a person.
          this.log.warn(`Auto-match skipped for line ${line.id}: ${e instanceof Error ? e.message : e}`);
        }
      }
      if (any) {
        matched++;
        docs = await this.openDocuments(tenantId); // balances changed
      }
    }
    return matched;
  }

  private toPaymentLine(line: any, currency: string): PaymentLine {
    return {
      amount: d(line.amount), allocated: d(line.allocatedAmount), currency,
      reference: line.reference, description: line.description,
      counterpartyName: line.counterpartyName, counterpartyPhone: line.counterpartyPhone,
    };
  }

  // ---- allocate / unallocate / ignore ----------------------------------------

  /**
   * Allocates part of a statement line to a document. Locks the line, then
   * the document (always in that order), re-checks both remaining amounts
   * inside the transaction, so concurrent allocations can't over-allocate.
   */
  async allocate(
    tenantId: string, userId: string | null, lineId: string, invoiceId: string, amountRaw: string,
    method: 'AUTO' | 'MANUAL' = 'MANUAL', note?: string,
  ) {
    let amount: Decimal;
    try { amount = new Decimal(amountRaw); } catch { throw new BadRequestException('amount must be a number'); }
    if (amount.lte(0) || amount.decimalPlaces() > 2) throw new BadRequestException('amount must be positive with at most 2 decimals');

    const result = await this.prisma.$transaction(async (tx: any) => {
      await tx.$queryRaw`SELECT id FROM statement_lines WHERE id = ${lineId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const line = await tx.statementLine.findFirst({ where: { id: lineId, tenantId }, include: { account: true } });
      if (!line) throw new NotFoundException('Statement line not found');
      if (line.status === 'IGNORED') throw new BadRequestException('This line is ignored; un-ignore it first');

      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const doc = await tx.invoice.findFirst({ where: { id: invoiceId, tenantId } });
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'ISSUED') throw new BadRequestException('Payments can only be applied to issued documents');
      if (doc.type === 'CREDIT_NOTE') throw new BadRequestException('Payments cannot be applied to a credit note');
      if (doc.currency !== line.account.currency) throw new BadRequestException(`Currency mismatch: ${doc.currency} document, ${line.account.currency} account`);

      const lineLeft = d(line.amount).minus(d(line.allocatedAmount));
      if (amount.gt(lineLeft)) throw new BadRequestException(`Only ${lineLeft.toFixed(2)} of this payment is unallocated`);
      const bal = (await this.balances(tenantId, [doc], tx)).get(doc.id)!;
      if (amount.gt(bal.balance)) throw new BadRequestException(`${doc.number} only has ${new Decimal(bal.balance).toFixed(2)} outstanding`);

      const allocation = await tx.paymentAllocation.create({
        data: { tenantId, lineId, invoiceId, amount: amount.toFixed(2), method, note: note?.slice(0, 300), createdById: userId },
      });
      const allocated = d(line.allocatedAmount).plus(amount);
      await tx.statementLine.update({
        where: { id: lineId }, data: { allocatedAmount: allocated.toFixed(2), status: lineStatus(d(line.amount), allocated) },
      });
      return { allocation, number: doc.number };
    });

    await this.audit.record({
      tenantId, userId: userId ?? undefined, action: method === 'AUTO' ? 'PAYMENT_AUTO_ALLOCATED' : 'PAYMENT_ALLOCATED',
      resourceType: 'Invoice', resourceId: invoiceId,
      newState: { lineId, allocationId: result.allocation.id, amount: amount.toFixed(2), number: result.number, note },
    });
    return result.allocation;
  }

  async unallocate(tenantId: string, userId: string, allocationId: string) {
    const removed = await this.prisma.$transaction(async (tx: any) => {
      const a = await tx.paymentAllocation.findFirst({ where: { id: allocationId, tenantId } });
      if (!a) throw new NotFoundException('Allocation not found');
      await tx.$queryRaw`SELECT id FROM statement_lines WHERE id = ${a.lineId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const line = await tx.statementLine.findFirstOrThrow({ where: { id: a.lineId, tenantId } });
      await tx.paymentAllocation.delete({ where: { id: a.id } });
      const allocated = Decimal.max(0, d(line.allocatedAmount).minus(d(a.amount)));
      await tx.statementLine.update({
        where: { id: line.id }, data: { allocatedAmount: allocated.toFixed(2), status: lineStatus(d(line.amount), allocated) },
      });
      return a;
    });
    await this.audit.record({
      tenantId, userId, action: 'PAYMENT_UNALLOCATED', resourceType: 'Invoice', resourceId: removed.invoiceId,
      previousState: { lineId: removed.lineId, amount: d(removed.amount).toFixed(2), method: removed.method, note: removed.note },
    });
    return { ok: true };
  }

  async ignore(tenantId: string, userId: string, lineId: string, reason: string) {
    const line = await this.prisma.statementLine.findFirst({ where: { id: lineId, tenantId } });
    if (!line) throw new NotFoundException('Statement line not found');
    if (d(line.allocatedAmount).gt(0)) throw new BadRequestException('Remove this line’s allocations before ignoring it');
    const res = await this.prisma.statementLine.updateMany({
      where: { id: lineId, tenantId, allocatedAmount: 0 }, data: { status: 'IGNORED', ignoredReason: reason.trim().slice(0, 300) },
    });
    if (res.count !== 1) throw new ConflictException('The line changed meanwhile; reload and try again');
    await this.audit.record({ tenantId, userId, action: 'STATEMENT_LINE_IGNORED', resourceType: 'StatementLine', resourceId: lineId, newState: { reason } });
    return this.prisma.statementLine.findUnique({ where: { id: lineId } });
  }

  async unignore(tenantId: string, userId: string, lineId: string) {
    const res = await this.prisma.statementLine.updateMany({
      where: { id: lineId, tenantId, status: 'IGNORED' }, data: { status: 'UNMATCHED', ignoredReason: null },
    });
    if (res.count !== 1) throw new NotFoundException('No ignored line with this ID');
    await this.audit.record({ tenantId, userId, action: 'STATEMENT_LINE_UNIGNORED', resourceType: 'StatementLine', resourceId: lineId });
    return this.prisma.statementLine.findUnique({ where: { id: lineId } });
  }

  // ---- read ------------------------------------------------------------------

  listImports(tenantId: string) {
    return this.prisma.statementImport.findMany({
      where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 50, include: { account: { select: { name: true, kind: true } } },
    });
  }

  async listLines(tenantId: string, q: {
    status?: 'UNMATCHED' | 'PARTIAL' | 'MATCHED' | 'IGNORED'; accountId?: string; limit?: number; offset?: number;
  }) {
    const lines = await this.prisma.statementLine.findMany({
      where: { tenantId, ...(q.status && { status: q.status }), ...(q.accountId && { accountId: q.accountId }) },
      orderBy: { transactionDate: 'desc' },
      take: Math.min(q.limit ?? 50, 200),
      skip: q.offset ?? 0,
      include: {
        account: { select: { name: true, kind: true, currency: true } },
        allocations: { include: { invoice: { select: { number: true, type: true } } }, orderBy: { createdAt: 'asc' } },
      },
    });

    const needsSuggestions = lines.filter((l) => l.status === 'UNMATCHED' || l.status === 'PARTIAL');
    const docs = needsSuggestions.length ? await this.openDocuments(tenantId) : [];
    return lines.map((l) => ({
      ...l,
      unallocatedAmount: d(l.amount).minus(d(l.allocatedAmount)).toFixed(2),
      suggestions: (l.status === 'UNMATCHED' || l.status === 'PARTIAL')
        ? suggest(this.toPaymentLine(l, l.account.currency), docs) : ([] as Proposal[]),
    }));
  }

  async summary(tenantId: string) {
    const [byStatus, docs] = await Promise.all([
      this.prisma.statementLine.groupBy({ by: ['status'], where: { tenantId }, _count: { _all: true }, _sum: { amount: true, allocatedAmount: true } }),
      this.openDocuments(tenantId),
    ]);
    const lines: Record<string, number> = { UNMATCHED: 0, PARTIAL: 0, MATCHED: 0, IGNORED: 0 };
    let unallocated = new Decimal(0);
    for (const s of byStatus) {
      lines[s.status] = s._count._all;
      if (s.status === 'UNMATCHED' || s.status === 'PARTIAL') unallocated = unallocated.plus(d(s._sum.amount)).minus(d(s._sum.allocatedAmount));
    }
    const outstanding = docs.reduce((sum, x) => sum.plus(x.balance), new Decimal(0));
    return { lines, unallocatedAmount: unallocated.toFixed(2), openDocuments: docs.length, outstandingAmount: outstanding.toFixed(2) };
  }

  /** Allocations for one document, with where the money came from. */
  allocationsFor(tenantId: string, invoiceId: string) {
    return this.prisma.paymentAllocation.findMany({
      where: { tenantId, invoiceId },
      orderBy: { createdAt: 'asc' },
      include: { line: { select: { externalRef: true, transactionDate: true, counterpartyName: true, account: { select: { name: true, kind: true } } } } },
    });
  }
}
