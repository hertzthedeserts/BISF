import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateCustomerDto } from './customers.dto';

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async create(tenantId: string, userId: string, dto: CreateCustomerDto) {
    if (dto.kraPin) {
      const dup = await this.prisma.customer.findFirst({ where: { tenantId, kraPin: dto.kraPin } });
      if (dup) throw new ConflictException('A customer with this KRA PIN already exists');
    }
    const customer = await this.prisma.customer.create({ data: { tenantId, ...dto } });
    await this.audit.record({
      tenantId, userId, action: 'CUSTOMER_CREATED', resourceType: 'Customer',
      resourceId: customer.id, newState: { name: customer.name },
    });
    return customer;
  }

  list(tenantId: string) {
    return this.prisma.customer.findMany({ where: { tenantId }, orderBy: { name: 'asc' } });
  }

  async findOne(tenantId: string, id: string) {
    const c = await this.prisma.customer.findFirst({ where: { id, tenantId } });
    if (!c) throw new NotFoundException('Customer not found');
    return c;
  }
}
