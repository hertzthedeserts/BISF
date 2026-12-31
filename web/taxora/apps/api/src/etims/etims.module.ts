import { Module } from '@nestjs/common';
import { EtimsController } from './etims.controller';
import { EtimsService } from './etims.service';
import { EtimsWorker } from './etims.worker';
import { ETIMS_ADAPTERS } from './etims.types';
import { SimulatorAdapter } from './adapters/simulator.adapter';
import { OscuAdapter } from './adapters/oscu.adapter';

@Module({
  controllers: [EtimsController],
  providers: [
    EtimsService,
    EtimsWorker,
    // One adapter per mode. Tests override this token with fakes.
    { provide: ETIMS_ADAPTERS, useFactory: () => ({ SIMULATOR: new SimulatorAdapter(), OSCU: new OscuAdapter() }) },
  ],
  exports: [EtimsService],
})
export class EtimsModule {}
