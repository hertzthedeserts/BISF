import { Module } from '@nestjs/common';
import { InvoicesController } from './invoices.controller';
import { InvoicesService } from './invoices.service';
import { EtimsModule } from '../etims/etims.module';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [EtimsModule, ReconciliationModule, BillingModule],
  controllers: [InvoicesController],
  providers: [InvoicesService],
  exports: [InvoicesService],
})
export class InvoicesModule {}
