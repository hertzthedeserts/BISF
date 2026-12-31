import { Module } from '@nestjs/common';
import { PermitsController } from './permits.controller';
import { PermitsService } from './permits.service';
import { BillingModule } from '../billing/billing.module';

@Module({ imports: [BillingModule], controllers: [PermitsController], providers: [PermitsService], exports: [PermitsService] })
export class PermitsModule {}
