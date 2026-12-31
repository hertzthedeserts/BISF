import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { EtimsService } from './etims.service';

/**
 * Background retry loop for the eTIMS queue. A plain in-process timer is
 * enough while there is one API instance; the claim-and-lock logic in
 * EtimsService.processSubmission already makes several instances safe.
 * Phase 4 can move this onto the planned Redis queue without changing
 * the service.
 *
 * ETIMS_WORKER_ENABLED=false turns it off (tests); ETIMS_WORKER_INTERVAL_MS
 * sets how often it looks for due submissions (default 30s).
 */
@Injectable()
export class EtimsWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('EtimsWorker');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly etims: EtimsService) {}

  onApplicationBootstrap() {
    if (process.env.ETIMS_WORKER_ENABLED === 'false') return;
    const every = Number(process.env.ETIMS_WORKER_INTERVAL_MS ?? 30_000);
    this.timer = setInterval(() => void this.tick(), every);
    this.timer.unref();
    this.log.log(`eTIMS retry worker running every ${every}ms`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return; // never overlap ticks
    this.running = true;
    try {
      const n = await this.etims.processDue();
      if (n) this.log.log(`Processed ${n} due eTIMS submission(s)`);
    } catch (e) {
      this.log.error(`eTIMS worker tick failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.running = false;
    }
  }
}
