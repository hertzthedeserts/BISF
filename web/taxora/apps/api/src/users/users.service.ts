import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  // Every method takes tenantId explicitly and filters by it — this is
  // layer one of tenant isolation, independent of RLS (layer two).
  // Never remove the tenantId filter even though RLS also enforces it.
  async listForTenant(tenantId: string) {
    return this.prisma.user.findMany({
      where: { tenantId },
      select: { id: true, email: true, fullName: true, isActive: true, createdAt: true },
    });
  }

  async findOneInTenant(tenantId: string, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, tenantId },
      select: { id: true, email: true, fullName: true, isActive: true, createdAt: true },
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }
}
