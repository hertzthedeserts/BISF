import { createHash } from 'crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { canonicalCounty, daysUntil, detectFileType, KENYAN_COUNTIES, permitStatus, PermitStatus, safeFileName } from './permits-domain';
import { CreateLocationDto, CreatePermitDto, RenewPermitDto, UpdateLocationDto, UpdatePermitDto } from './dto/permits.dto';
import { BillingService } from '../billing/billing.service';

const MAX_DOC_BYTES = 5 * 1024 * 1024;
const MAX_DOCS_PER_PERMIT = 10;
const DOC_SELECT = { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true } as const; // never `data` in lists

const toDate = (v?: string) => (v ? new Date(v) : undefined);

@Injectable()
export class PermitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
  ) {}

  counties() {
    return KENYAN_COUNTIES;
  }

  // ---- locations ---------------------------------------------------------------

  listLocations(tenantId: string) {
    return this.prisma.businessLocation.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
  }

  private county(raw: string) {
    const c = canonicalCounty(raw);
    if (!c) throw new BadRequestException(`"${raw}" is not one of Kenya's 47 counties`);
    return c;
  }

  async createLocation(tenantId: string, userId: string, dto: CreateLocationDto) {
    const name = dto.name.trim();
    if (await this.prisma.businessLocation.findFirst({ where: { tenantId, name } })) {
      throw new ConflictException('A location with this name already exists');
    }
    await this.billing.assertCan(tenantId, 'ADD_LOCATION');
    const loc = await this.prisma.businessLocation.create({
      data: { tenantId, name, county: this.county(dto.county), town: dto.town?.trim() || null, address: dto.address?.trim() || null },
    });
    await this.audit.record({ tenantId, userId, action: 'LOCATION_CREATED', resourceType: 'BusinessLocation', resourceId: loc.id, newState: { name, county: loc.county } });
    return loc;
  }

  async updateLocation(tenantId: string, userId: string, id: string, dto: UpdateLocationDto) {
    const before = await this.prisma.businessLocation.findFirst({ where: { id, tenantId } });
    if (!before) throw new NotFoundException('Location not found');
    const data: Record<string, unknown> = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.county !== undefined) data.county = this.county(dto.county);
    if (dto.town !== undefined) data.town = dto.town.trim() || null;
    if (dto.address !== undefined) data.address = dto.address.trim() || null;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (data.name && data.name !== before.name
      && await this.prisma.businessLocation.findFirst({ where: { tenantId, name: data.name as string } })) {
      throw new ConflictException('A location with this name already exists');
    }
    const loc = await this.prisma.businessLocation.update({ where: { id }, data });
    await this.audit.record({
      tenantId, userId, action: 'LOCATION_UPDATED', resourceType: 'BusinessLocation', resourceId: id,
      previousState: { name: before.name, county: before.county, isActive: before.isActive }, newState: data,
    });
    return loc;
  }

  // ---- permits -----------------------------------------------------------------

  private decorate<T extends { validUntil: Date | null; renewalLeadDays: number; replacedBy?: { id: string } | null }>(p: T, now = new Date()) {
    return {
      ...p,
      status: permitStatus({ validUntil: p.validUntil, renewalLeadDays: p.renewalLeadDays, renewed: !!p.replacedBy }, now),
      daysUntilExpiry: daysUntil(p.validUntil, now),
    };
  }

  private include = {
    location: { select: { id: true, name: true, county: true } },
    replacedBy: { select: { id: true } },
    replacesPermit: { select: { id: true, name: true, validUntil: true } },
    _count: { select: { documents: true } },
  } as const;

  async listPermits(tenantId: string, q: { status?: PermitStatus; locationId?: string }) {
    const rows = await this.prisma.permit.findMany({
      where: { tenantId, ...(q.locationId && { locationId: q.locationId }) },
      include: this.include,
      orderBy: [{ validUntil: 'asc' }, { createdAt: 'asc' }],
    });
    const now = new Date();
    const out = rows.map((r) => this.decorate(r, now));
    return q.status ? out.filter((p) => p.status === q.status) : out;
  }

  async getPermit(tenantId: string, id: string) {
    const p = await this.prisma.permit.findFirst({
      where: { id, tenantId },
      include: { ...this.include, documents: { select: DOC_SELECT, orderBy: { createdAt: 'asc' } } },
    });
    if (!p) throw new NotFoundException('Permit not found');
    return this.decorate(p);
  }

  private async assertLocation(tenantId: string, locationId: string) {
    const loc = await this.prisma.businessLocation.findFirst({ where: { id: locationId, tenantId } });
    if (!loc) throw new NotFoundException('Location not found');
    if (!loc.isActive) throw new BadRequestException('This location is deactivated');
    return loc;
  }

  private checkDates(validFrom?: Date | null, validUntil?: Date | null) {
    if (validFrom && validUntil && validUntil < validFrom) throw new BadRequestException('validUntil must be on or after validFrom');
  }

  async createPermit(tenantId: string, userId: string, dto: CreatePermitDto) {
    await this.assertLocation(tenantId, dto.locationId);
    this.checkDates(toDate(dto.validFrom), toDate(dto.validUntil));
    const p = await this.prisma.permit.create({
      data: {
        tenantId, locationId: dto.locationId, kind: dto.kind, name: dto.name.trim(), issuingAuthority: dto.issuingAuthority.trim(),
        permitNumber: dto.permitNumber?.trim() || null, validFrom: toDate(dto.validFrom), validUntil: toDate(dto.validUntil),
        feePaid: dto.feePaid ? new Decimal(dto.feePaid).toFixed(2) : null, feePaidOn: toDate(dto.feePaidOn),
        paymentReference: dto.paymentReference?.trim() || null, renewalLeadDays: dto.renewalLeadDays ?? 30,
        notes: dto.notes?.trim() || null, createdById: userId,
      },
      include: this.include,
    });
    await this.audit.record({
      tenantId, userId, action: 'PERMIT_CREATED', resourceType: 'Permit', resourceId: p.id,
      newState: { kind: p.kind, name: p.name, locationId: p.locationId, validUntil: p.validUntil },
    });
    return this.decorate(p);
  }

  async updatePermit(tenantId: string, userId: string, id: string, dto: UpdatePermitDto) {
    const before = await this.prisma.permit.findFirst({ where: { id, tenantId } });
    if (!before) throw new NotFoundException('Permit not found');
    if (dto.locationId && dto.locationId !== before.locationId) await this.assertLocation(tenantId, dto.locationId);

    const data: Record<string, unknown> = {};
    const str = (v: string | undefined) => (v === undefined ? undefined : v.trim() || null);
    for (const k of ['permitNumber', 'paymentReference', 'notes'] as const) if (dto[k] !== undefined) data[k] = str(dto[k]);
    for (const k of ['name', 'issuingAuthority'] as const) if (dto[k] !== undefined) data[k] = dto[k]!.trim();
    for (const k of ['validFrom', 'validUntil', 'feePaidOn'] as const) if (dto[k] !== undefined) data[k] = toDate(dto[k]) ?? null;
    if (dto.locationId !== undefined) data.locationId = dto.locationId;
    if (dto.kind !== undefined) data.kind = dto.kind;
    if (dto.renewalLeadDays !== undefined) data.renewalLeadDays = dto.renewalLeadDays;
    if (dto.feePaid !== undefined) data.feePaid = new Decimal(dto.feePaid).toFixed(2);
    this.checkDates((data.validFrom as Date | undefined) ?? before.validFrom, (data.validUntil as Date | undefined) ?? before.validUntil);

    const p = await this.prisma.permit.update({ where: { id }, data, include: this.include });
    const changed = Object.keys(data);
    await this.audit.record({
      tenantId, userId, action: 'PERMIT_UPDATED', resourceType: 'Permit', resourceId: id,
      previousState: Object.fromEntries(changed.map((k) => [k, (before as any)[k]])), newState: data,
    });
    return this.decorate(p);
  }

  /** Records the next permit in the chain; the old one becomes RENEWED. */
  async renewPermit(tenantId: string, userId: string, id: string, dto: RenewPermitDto) {
    const old = await this.prisma.permit.findFirst({ where: { id, tenantId }, include: { replacedBy: true } });
    if (!old) throw new NotFoundException('Permit not found');
    if (old.replacedBy) throw new ConflictException('This permit was already renewed');
    this.checkDates(toDate(dto.validFrom), toDate(dto.validUntil));

    let p;
    try {
      p = await this.prisma.permit.create({
        data: {
          tenantId, locationId: old.locationId, kind: old.kind, issuingAuthority: old.issuingAuthority,
          name: dto.name?.trim() || old.name, replacesPermitId: old.id, renewalLeadDays: old.renewalLeadDays,
          permitNumber: dto.permitNumber?.trim() || null, validFrom: toDate(dto.validFrom), validUntil: toDate(dto.validUntil),
          feePaid: dto.feePaid ? new Decimal(dto.feePaid).toFixed(2) : null, feePaidOn: toDate(dto.feePaidOn),
          paymentReference: dto.paymentReference?.trim() || null, notes: dto.notes?.trim() || null, createdById: userId,
        },
        include: this.include,
      });
    } catch (e: any) {
      if (e?.code === 'P2002') throw new ConflictException('This permit was already renewed'); // concurrent renew
      throw e;
    }
    await this.audit.record({
      tenantId, userId, action: 'PERMIT_RENEWED', resourceType: 'Permit', resourceId: p.id,
      previousState: { permitId: old.id, validUntil: old.validUntil }, newState: { validUntil: p.validUntil },
    });
    return this.decorate(p);
  }

  // ---- documents -----------------------------------------------------------------

  async addDocument(tenantId: string, userId: string, permitId: string, file?: { originalname: string; buffer: Buffer; size: number }) {
    const permit = await this.prisma.permit.findFirst({ where: { id: permitId, tenantId }, include: { _count: { select: { documents: true } } } });
    if (!permit) throw new NotFoundException('Permit not found');
    if (!file?.buffer?.length) throw new BadRequestException('Attach the scan in the "file" field');
    if (file.size > MAX_DOC_BYTES) throw new BadRequestException('Files are limited to 5 MB');
    if (permit._count.documents >= MAX_DOCS_PER_PERMIT) throw new BadRequestException(`A permit can have at most ${MAX_DOCS_PER_PERMIT} files`);
    const mimeType = detectFileType(file.buffer);
    if (!mimeType) throw new BadRequestException('Only PDF, PNG or JPEG files are accepted');

    const doc = await this.prisma.permitDocument.create({
      data: {
        tenantId, permitId, fileName: safeFileName(file.originalname), mimeType, sizeBytes: file.buffer.length,
        sha256: createHash('sha256').update(file.buffer).digest('hex'), data: file.buffer, createdById: userId,
      },
      select: DOC_SELECT,
    });
    await this.audit.record({ tenantId, userId, action: 'PERMIT_DOCUMENT_ADDED', resourceType: 'Permit', resourceId: permitId, newState: { documentId: doc.id, fileName: doc.fileName } });
    return doc;
  }

  async getDocument(tenantId: string, permitId: string, docId: string) {
    const doc = await this.prisma.permitDocument.findFirst({ where: { id: docId, permitId, tenantId } });
    if (!doc) throw new NotFoundException('File not found');
    return doc;
  }

  async deleteDocument(tenantId: string, userId: string, permitId: string, docId: string) {
    const doc = await this.prisma.permitDocument.findFirst({ where: { id: docId, permitId, tenantId }, select: DOC_SELECT });
    if (!doc) throw new NotFoundException('File not found');
    await this.prisma.permitDocument.delete({ where: { id: docId } });
    await this.audit.record({ tenantId, userId, action: 'PERMIT_DOCUMENT_DELETED', resourceType: 'Permit', resourceId: permitId, previousState: { documentId: doc.id, fileName: doc.fileName } });
    return { ok: true };
  }

  // ---- dashboard -----------------------------------------------------------------

  async summary(tenantId: string) {
    const all = await this.listPermits(tenantId, {});
    const counts: Record<PermitStatus, number> = { PENDING: 0, ACTIVE: 0, EXPIRING: 0, EXPIRED: 0, RENEWED: 0 };
    for (const p of all) counts[p.status]++;
    const year = new Date().getUTCFullYear();
    const feesThisYear = all
      .filter((p) => p.feePaid && p.feePaidOn && p.feePaidOn.getUTCFullYear() === year)
      .reduce((s, p) => s.plus(p.feePaid!.toString()), new Decimal(0));
    const needsAction = all
      .filter((p) => p.status === 'EXPIRED' || p.status === 'EXPIRING' || p.status === 'PENDING')
      .map((p) => ({ id: p.id, name: p.name, status: p.status, validUntil: p.validUntil, daysUntilExpiry: p.daysUntilExpiry, location: p.location }));
    return { counts, feesThisYear: feesThisYear.toFixed(2), year, needsAction };
  }
}
