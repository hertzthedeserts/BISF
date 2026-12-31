import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { BillingService } from './billing.service';

/**
 * Keeps subscriptions current even for tenants nobody is using, so platform
 * invoices are raised on time. Every request that checks entitlements also
 * syncs its own tenant, so this is a backstop, not the only trigger.
 * BILLING_WORKER_ENABLED=false turns it off; BILLING_WORKER_INTERVAL_MS sets the pace (default 1h).
 */
@Injectable()
export class BillingWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('BillingWorker');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly billing: BillingService) {}

  onApplicationBootstrap() {
    if (process.env.BILLING_WORKER_ENABLED === 'false') return;
    const every = Number(process.env.BILLING_WORKER_INTERVAL_MS ?? 3_600_000);
    this.timer = setInterval(() => void this.tick(), every);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.billing.syncAll();
    } catch (e) {
      this.log.error(`Billing worker tick failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.running = false;
    }
  }
}
