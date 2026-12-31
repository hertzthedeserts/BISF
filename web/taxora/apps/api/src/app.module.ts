import { Module } from '@nestjs/common';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { TenantsModule } from './tenants/tenants.module';
import { AuditModule } from './audit/audit.module';
import { CustomersModule } from './customers/customers.module';
import { ProductsModule } from './products/products.module';
import { InvoicesModule } from './invoices/invoices.module';
import { EtimsModule } from './etims/etims.module';
import { ReconciliationModule } from './reconciliation/reconciliation.module';
import { PermitsModule } from './permits/permits.module';
import { BillingModule } from './billing/billing.module';
import { ApiKeysModule } from './api-keys/api-keys.module';
import { PlatformAdminModule } from './platform-admin/platform-admin.module';
import { ScimModule } from './scim/scim.module';
import { SsoModule } from './sso/sso.module';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 100 }],
      // Only the e2e test setup sets this (test/setup-env.ts). Overriding
      // ThrottlerGuard in tests does not reach the global APP_GUARD, so the
      // 5/min login limit used to break any suite with more than 5 logins.
      skipIf: () => process.env.THROTTLE_DISABLED === 'true',
    }),
    PrismaModule,
    AuditModule,
    AuthModule,
    UsersModule,
    TenantsModule,
    CustomersModule,
    ProductsModule,
    InvoicesModule,
    EtimsModule,
    ReconciliationModule,
    PermitsModule,
    BillingModule,
    ApiKeysModule,
    PlatformAdminModule,
    ScimModule,
    SsoModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
