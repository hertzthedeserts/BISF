import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateProductDto } from './products.dto';

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async create(tenantId: string, userId: string, dto: CreateProductDto) {
    if (dto.sku) {
      const dup = await this.prisma.product.findFirst({ where: { tenantId, sku: dto.sku } });
      if (dup) throw new ConflictException('A product with this SKU already exists');
    }
    const p = await this.prisma.product.create({ data: { tenantId, ...dto } });
    await this.audit.record({
      tenantId, userId, action: 'PRODUCT_CREATED', resourceType: 'Product',
      resourceId: p.id, newState: { name: p.name, taxCategory: p.taxCategory },
    });
    return p;
  }

  list(tenantId: string) {
    return this.prisma.product.findMany({ where: { tenantId }, orderBy: { name: 'asc' } });
  }

  async findOne(tenantId: string, id: string) {
    const p = await this.prisma.product.findFirst({ where: { id, tenantId } });
    if (!p) throw new NotFoundException('Product not found');
    return p;
  }
}
