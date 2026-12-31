import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

// Wraps PrismaClient and exposes `forTenant` so every query in the app
// goes through a connection that has app.current_tenant_id set for
// Postgres RLS (see scripts/rls-setup.sql). This is the SECOND layer of
// tenant isolation, behind explicit tenantId filters in each query.
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * Run `fn` inside a transaction scoped to `tenantId` — sets the
   * Postgres session variable RLS policies check against, so even a
   * bug that forgets a `where: { tenantId }` clause cannot leak
   * cross-tenant rows.
   */
  async forTenant<T>(tenantId: string, fn: (tx: PrismaClient) => Promise<T>): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantId);
      return fn(tx as unknown as PrismaClient);
    });
  }
}
