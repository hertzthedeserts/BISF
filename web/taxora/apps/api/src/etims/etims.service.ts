import {
  BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ETIMS_ADAPTERS, EtimsAdapter, EtimsError, EtimsMode } from './etims.types';
import { buildQrData, buildSalesPayload, EtimsPayloadError } from './etims-payload';
import { backoffDelayMs, shouldRetry } from './retry-policy';
import { decryptSecret, encryptSecret } from './secret-box';
import { UpsertDeviceDto } from './dto/etims.dto';

const LOCK_MS = 2 * 60_000;              // a worker's claim on a submission
const WAIT_FOR_ORIGINAL_MS = 60_000;     // credit note waiting for its invoice
const DEFAULT_QR_BASE =
  'https://etims-sbx.kra.go.ke/common/link/etims/receipt/indexEtimsReceiptData';

/** Submission fields safe to return with an invoice (no payloads, no lock). */
export const ETIMS_PUBLIC_SELECT = {
  id: true, status: true, mode: true, sdcId: true, traderInvoiceNo: true, attempts: true,
  nextAttemptAt: true, lastError: true, receiptNo: true, totalReceiptNo: true, internalData: true,
  receiptSignature: true, cuInvoiceNo: true, sdcDateTime: true, qrData: true, submittedAt: true,
} as const;

const DEVICE_PUBLIC_SELECT = {
  id: true, mode: true, kraPin: true, branchId: true, deviceSerial: true, status: true,
  sdcId: true, mrcNo: true, lastInvoiceNo: true, initializedAt: true, updatedAt: true,
  cmcKeyEncrypted: true, // replaced by hasCmcKey before returning
} as const;

@Injectable()
export class EtimsService {
  private readonly log = new Logger('Etims');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ETIMS_ADAPTERS) private readonly adapters: Record<EtimsMode, EtimsAdapter>,
  ) {}

  // ---- device ---------------------------------------------------------------

  availableModes(): EtimsMode[] {
    return (Object.keys(this.adapters) as EtimsMode[]).filter((m) => this.adapters[m].isAvailable());
  }

  async getDevice(tenantId: string) {
    const d = await this.prisma.etimsDevice.findUnique({ where: { tenantId }, select: DEVICE_PUBLIC_SELECT });
    return { device: d ? this.publicDevice(d) : null, availableModes: this.availableModes() };
  }

  async upsertDevice(tenantId: string, userId: string, dto: UpsertDeviceDto) {
    if (!this.adapters[dto.mode]?.isAvailable()) {
      throw new BadRequestException(`eTIMS mode ${dto.mode} is not available on this server`);
    }
    const branchId = dto.branchId ?? '00';
    const kraPin = dto.kraPin.toUpperCase();
    const existing = await this.prisma.etimsDevice.findUnique({ where: { tenantId } });

    const identityChanged = !existing || existing.mode !== dto.mode || existing.kraPin !== kraPin
      || existing.branchId !== branchId || existing.deviceSerial !== dto.deviceSerial;

    if (existing && identityChanged) {
      const pending = await this.prisma.etimsSubmission.count({ where: { tenantId, status: 'PENDING' } });
      if (pending > 0) {
        throw new ConflictException(`${pending} document(s) are still waiting to be sent to eTIMS. Let them finish (or fail) before changing the device.`);
      }
    }

    const data = { mode: dto.mode, kraPin, branchId, deviceSerial: dto.deviceSerial };
    const reset = { status: 'NOT_INITIALIZED' as const, sdcId: null, mrcNo: null, cmcKeyEncrypted: null, initializedAt: null };
    const device = existing
      ? await this.prisma.etimsDevice.update({
          where: { tenantId }, data: identityChanged ? { ...data, ...reset } : data, select: DEVICE_PUBLIC_SELECT,
        })
      : await this.prisma.etimsDevice.create({ data: { tenantId, ...data }, select: DEVICE_PUBLIC_SELECT });

    await this.audit.record({
      tenantId, userId, action: 'ETIMS_DEVICE_CONFIGURED', resourceType: 'EtimsDevice', resourceId: device.id,
      previousState: existing ? { mode: existing.mode, kraPin: existing.kraPin, branchId: existing.branchId, deviceSerial: existing.deviceSerial } : undefined,
      newState: { ...data, reinitializationRequired: identityChanged },
    });
    return this.publicDevice(device);
  }

  async initializeDevice(tenantId: string, userId: string) {
    const device = await this.prisma.etimsDevice.findUnique({ where: { tenantId } });
    if (!device) throw new NotFoundException('Configure the eTIMS device first');
    const adapter = this.adapters[device.mode as EtimsMode];
    if (!adapter?.isAvailable()) throw new BadRequestException(`eTIMS mode ${device.mode} is not available on this server`);

    let result;
    try {
      result = await adapter.initialize({ kraPin: device.kraPin, branchId: device.branchId, deviceSerial: device.deviceSerial });
    } catch (e) {
      if (e instanceof EtimsError) {
        if (e.retryable) throw new ServiceUnavailableException(e.message);
        throw new BadRequestException(e.message);
      }
      throw e;
    }

    // Keep trader invoice numbers unique per control unit, even if this
    // control unit was used before under an earlier configuration.
    const last = await this.prisma.etimsSubmission.aggregate({ where: { sdcId: result.sdcId }, _max: { traderInvoiceNo: true } });
    const updated = await this.prisma.etimsDevice.update({
      where: { tenantId },
      data: {
        status: 'ACTIVE', sdcId: result.sdcId, mrcNo: result.mrcNo,
        cmcKeyEncrypted: result.cmcKey ? encryptSecret(result.cmcKey) : null,
        lastInvoiceNo: device.sdcId === result.sdcId ? device.lastInvoiceNo : (last._max.traderInvoiceNo ?? 0),
        initializedAt: new Date(),
      },
      select: DEVICE_PUBLIC_SELECT,
    });

    await this.audit.record({
      tenantId, userId, action: 'ETIMS_DEVICE_INITIALIZED', resourceType: 'EtimsDevice', resourceId: device.id,
      newState: { mode: device.mode, sdcId: result.sdcId, mrcNo: result.mrcNo }, // never the cmcKey
    });
    return this.publicDevice(updated);
  }

  private publicDevice(d: { cmcKeyEncrypted: string | null } & Record<string, unknown>) {
    const { cmcKeyEncrypted, ...rest } = d;
    return { ...rest, hasCmcKey: !!cmcKeyEncrypted };
  }

  // ---- queue ----------------------------------------------------------------

  /**
   * Called INSIDE the transaction that issues a document, so issuing and
   * queueing succeed or fail together. Returns the submission id, or null
   * when the tenant has no active device (the document stays NOT_SUBMITTED).
   */
  async enqueueInTx(tx: any, tenantId: string, invoiceId: string): Promise<string | null> {
    const device = await tx.etimsDevice.findFirst({ where: { tenantId, status: 'ACTIVE' } });
    if (!device?.sdcId) return null;

    // Atomic per-device counter: retries reuse this number, never a new one.
    const counted = await tx.etimsDevice.update({ where: { id: device.id }, data: { lastInvoiceNo: { increment: 1 } } });
    const sub = await tx.etimsSubmission.create({
      data: {
        tenantId, invoiceId, deviceId: device.id, mode: device.mode, sdcId: device.sdcId,
        traderInvoiceNo: counted.lastInvoiceNo, status: 'PENDING',
      },
    });
    await tx.invoice.updateMany({ where: { id: invoiceId, tenantId }, data: { etimsStatus: 'PENDING' } });
    return sub.id;
  }

  /** Worker entry point: process submissions that are due, across all tenants. */
  async processDue(limit = 20): Promise<number> {
    const now = new Date();
    const due = await this.prisma.etimsSubmission.findMany({
      where: { status: 'PENDING', nextAttemptAt: { lte: now }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
      orderBy: { nextAttemptAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    for (const { id } of due) await this.processSubmission(id);
    return due.length;
  }

  /**
   * Try to send one submission. Safe to call from several places at once:
   * only the caller that wins the claim does any work. Never throws for
   * eTIMS problems — they're recorded on the submission instead.
   */
  async processSubmission(id: string): Promise<void> {
    const now = new Date();
    const claim = await this.prisma.etimsSubmission.updateMany({
      where: { id, status: 'PENDING', OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
      data: { lockedUntil: new Date(now.getTime() + LOCK_MS) },
    });
    if (claim.count !== 1) return;

    try {
      await this.attempt(id);
    } catch (e) {
      // Unexpected bug or DB error: release the claim and retry later rather than lose the document.
      this.log.error(`eTIMS submission ${id} crashed: ${e instanceof Error ? e.message : e}`);
      await this.recordFailure(id, new EtimsError('Internal error while submitting; will retry', true)).catch(() => {});
    }
  }

  private async attempt(id: string) {
    const sub = await this.prisma.etimsSubmission.findUniqueOrThrow({
      where: { id },
      include: {
        device: true,
        invoice: { include: { lines: true, customer: true, originalInvoice: { include: { etimsSubmission: true } } } },
      },
    });
    const inv = sub.invoice;

    let originalTraderInvoiceNo: number | undefined;
    if (inv.type === 'CREDIT_NOTE') {
      const orig = inv.originalInvoice?.etimsSubmission;
      if (!orig) {
        return this.recordFailure(id, new EtimsError(
          `Original invoice ${inv.originalInvoice?.number ?? ''} was issued before eTIMS was set up, so KRA has no record to credit against`, false));
      }
      if (orig.status !== 'SUBMITTED') {
        // Not a failure: KRA must accept the invoice before its credit note.
        await this.prisma.etimsSubmission.update({
          where: { id },
          data: {
            lockedUntil: null, nextAttemptAt: new Date(Date.now() + WAIT_FOR_ORIGINAL_MS),
            lastError: `Waiting for original invoice ${inv.originalInvoice?.number} to be accepted by eTIMS`,
          },
        });
        return;
      }
      originalTraderInvoiceNo = orig.traderInvoiceNo;
    }

    let payload;
    try {
      payload = buildSalesPayload(
        {
          type: inv.type, number: inv.number, issueDate: inv.issueDate, issuedAt: inv.issuedAt, notes: inv.notes,
          customer: { name: inv.customer.name, kraPin: inv.customer.kraPin },
          lines: inv.lines.map((l: any) => ({ ...l, quantity: l.quantity.toString(), unitPrice: l.unitPrice.toString(),
            discount: l.discount.toString(), taxRate: l.taxRate.toString(), netAmount: l.netAmount.toString(),
            taxAmount: l.taxAmount.toString(), grossAmount: l.grossAmount.toString() })),
        },
        {
          kraPin: sub.device.kraPin, branchId: sub.device.branchId, traderInvoiceNo: sub.traderInvoiceNo,
          originalTraderInvoiceNo, originalNumber: inv.originalInvoice?.number,
        },
      );
    } catch (e) {
      if (e instanceof EtimsPayloadError) return this.recordFailure(id, new EtimsError(e.message, false));
      throw e;
    }

    const adapter = this.adapters[sub.mode as EtimsMode];
    try {
      if (!adapter?.isAvailable()) throw new EtimsError(`eTIMS mode ${sub.mode} is not available on this server`, true);
      const cmcKey = sub.device.cmcKeyEncrypted ? decryptSecret(sub.device.cmcKeyEncrypted) : null;
      const receipt = await adapter.submitSale({ kraPin: sub.device.kraPin, branchId: sub.device.branchId, cmcKey }, payload);

      const cuInvoiceNo = `${sub.sdcId}/${receipt.receiptNo}`;
      const qrData = buildQrData({
        mode: sub.mode as EtimsMode, kraPin: sub.device.kraPin, branchId: sub.device.branchId,
        receiptSignature: receipt.receiptSignature, cuInvoiceNo,
        qrBaseUrl: process.env.ETIMS_QR_BASE_URL || DEFAULT_QR_BASE,
      });

      await this.prisma.$transaction([
        this.prisma.etimsSubmission.update({
          where: { id },
          data: {
            status: 'SUBMITTED', attempts: { increment: 1 }, lockedUntil: null, lastError: null,
            requestPayload: payload as any, responsePayload: receipt.raw as any,
            receiptNo: receipt.receiptNo, totalReceiptNo: receipt.totalReceiptNo, internalData: receipt.internalData,
            receiptSignature: receipt.receiptSignature, sdcDateTime: receipt.sdcDateTime, cuInvoiceNo, qrData,
            submittedAt: new Date(),
          },
        }),
        this.prisma.invoice.update({ where: { id: inv.id }, data: { etimsStatus: 'SUBMITTED' } }),
      ]);
      await this.audit.record({
        tenantId: sub.tenantId, action: 'ETIMS_SUBMITTED', resourceType: 'Invoice', resourceId: inv.id,
        newState: { mode: sub.mode, cuInvoiceNo, traderInvoiceNo: sub.traderInvoiceNo },
      });
    } catch (e) {
      if (!(e instanceof EtimsError)) throw e;
      await this.recordFailure(id, e, payload);
    }
  }

  private async recordFailure(id: string, err: EtimsError, payload?: unknown) {
    const sub = await this.prisma.etimsSubmission.findUniqueOrThrow({ where: { id } });
    const attempts = sub.attempts + 1;
    const retry = shouldRetry(attempts, err.retryable);
    const message = err.message.slice(0, 500);

    await this.prisma.$transaction([
      this.prisma.etimsSubmission.update({
        where: { id },
        data: {
          attempts, lockedUntil: null, lastError: message,
          status: retry ? 'PENDING' : 'FAILED',
          nextAttemptAt: new Date(Date.now() + (retry ? backoffDelayMs(attempts) : 0)),
          ...(payload !== undefined && { requestPayload: payload as any }),
          ...(err.raw !== undefined && { responsePayload: err.raw as any }),
        },
      }),
      this.prisma.invoice.update({ where: { id: sub.invoiceId }, data: { etimsStatus: retry ? 'PENDING' : 'FAILED' } }),
    ]);

    this.log.warn(`eTIMS submission ${id} attempt ${attempts} failed (${retry ? 'will retry' : 'gave up'}): ${message}`);
    if (!retry) {
      await this.audit.record({
        tenantId: sub.tenantId, action: 'ETIMS_SUBMISSION_FAILED', resourceType: 'Invoice', resourceId: sub.invoiceId,
        newState: { attempts, error: message },
      });
    }
  }

  // ---- tenant-facing queue operations --------------------------------------

  async retry(tenantId: string, userId: string, invoiceId: string) {
    const sub = await this.prisma.etimsSubmission.findFirst({ where: { invoiceId, tenantId } });
    if (!sub) throw new NotFoundException('No eTIMS submission for this document');
    if (sub.status !== 'FAILED') throw new ConflictException(`Submission is ${sub.status}; only FAILED submissions can be retried`);

    await this.prisma.$transaction([
      this.prisma.etimsSubmission.update({
        where: { id: sub.id }, data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), lastError: null, lockedUntil: null },
      }),
      this.prisma.invoice.update({ where: { id: invoiceId }, data: { etimsStatus: 'PENDING' } }),
    ]);
    await this.audit.record({
      tenantId, userId, action: 'ETIMS_RETRY_REQUESTED', resourceType: 'Invoice', resourceId: invoiceId,
      previousState: { status: 'FAILED', attempts: sub.attempts, error: sub.lastError },
    });

    await this.processSubmission(sub.id);
    return this.getSubmission(tenantId, invoiceId);
  }

  listSubmissions(tenantId: string, q: { status?: 'PENDING' | 'SUBMITTED' | 'FAILED'; limit?: number; offset?: number }) {
    return this.prisma.etimsSubmission.findMany({
      where: { tenantId, ...(q.status && { status: q.status }) },
      orderBy: { createdAt: 'desc' },
      take: Math.min(q.limit ?? 50, 100),
      skip: q.offset ?? 0,
      select: {
        ...ETIMS_PUBLIC_SELECT, createdAt: true, invoiceId: true,
        invoice: { select: { number: true, type: true, total: true, currency: true, issueDate: true } },
      },
    });
  }

  async getSubmission(tenantId: string, invoiceId: string) {
    const sub = await this.prisma.etimsSubmission.findFirst({
      where: { invoiceId, tenantId },
      select: {
        ...ETIMS_PUBLIC_SELECT, createdAt: true, invoiceId: true, requestPayload: true, responsePayload: true,
        invoice: { select: { number: true, type: true, total: true, currency: true, issueDate: true } },
      },
    });
    if (!sub) throw new NotFoundException('No eTIMS submission for this document');
    return sub;
  }

  /** For the PDF: the seller PIN printed on the invoice comes from the device. */
  async sellerKraPin(tenantId: string): Promise<string | null> {
    const d = await this.prisma.etimsDevice.findUnique({ where: { tenantId }, select: { kraPin: true } });
    return d?.kraPin ?? null;
  }
}
