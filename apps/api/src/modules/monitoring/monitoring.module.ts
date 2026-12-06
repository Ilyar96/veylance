import {
  Inject,
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import { QUEUE_NAMES, type CheckJob } from '@veylance/contracts';
import {
  createLogger,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Env } from '../../config/env.js';
import { CHECKS_QUEUE, SchedulerService } from './scheduler.service.js';

const CHECKS_CONNECTION = Symbol('CHECKS_CONNECTION');

class QueueCleanup implements OnModuleDestroy {
  constructor(
    @Inject(CHECKS_QUEUE) private readonly queue: Queue<CheckJob>,
    @Inject(CHECKS_CONNECTION) private readonly connection: Redis,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}

@Module({})
export class MonitoringModule {
  static configure(
    env: Env,
    logger: ReturnType<typeof createLogger>,
  ): DynamicModule {
    const connection = createQueueConnection(env.REDIS_URL, false);
    connection.on('error', () => logger.error('Checks Redis connection error'));
    const queue = new Queue<CheckJob>(QUEUE_NAMES.CHECKS, {
      connection,
      prefix: QUEUE_PREFIX,
      defaultJobOptions: { removeOnComplete: 100, removeOnFail: 100 },
    });
    queue.on('error', () => logger.error('Checks queue error'));
    return {
      module: MonitoringModule,
      providers: [
        { provide: CHECKS_QUEUE, useValue: queue },
        { provide: CHECKS_CONNECTION, useValue: connection },
        SchedulerService,
        QueueCleanup,
      ],
      exports: [CHECKS_QUEUE],
    };
  }
}
