import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { SsoController } from './sso.controller';
import { SsoService } from './sso.service';

@Module({ imports: [AuthModule, BillingModule], controllers: [SsoController], providers: [SsoService] })
export class SsoModule {}
