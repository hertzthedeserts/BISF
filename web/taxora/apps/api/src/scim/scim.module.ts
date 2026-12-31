import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ScimController, ScimGuard } from './scim.controller';
import { ScimService } from './scim.service';

@Module({ imports: [BillingModule], controllers: [ScimController], providers: [ScimService, ScimGuard] })
export class ScimModule {}
