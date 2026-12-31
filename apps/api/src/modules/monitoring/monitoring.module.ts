import {
  Inject,
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  QUEUE_NAMES,
  type CheckJob,
  type SslCheckJob,
} from '@veylance/contracts';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import {
  createLogger,
  type createMetrics,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Env } from '../../config/env.js';
import { MonitoringReadController } from './monitoring-read.controller.js';
import { MonitoringReadService } from './monitoring-read.service.js';
import {
  REALTIME_ENV,
  REALTIME_LOGGER,
  REALTIME_METRICS,
  REALTIME_PROJECT_ACCESS,
  MonitoringProjectAccess,
  RealtimeGateway,
} from './realtime.gateway.js';
import {
  CHECKS_QUEUE,
  MONITORING_DB,
  SSL_CHECKS_QUEUE,
  SchedulerService,
} from './scheduler.service.js';
import { SslScheduleRecovery } from './ssl-schedules.js';

const CHECKS_CONNECTION = Symbol('CHECKS_CONNECTION');

class QueueCleanup implements OnModuleDestroy {
  constructor(
    @Inject(CHECKS_QUEUE) private readonly queue: Queue<CheckJob>,
    @Inject(SSL_CHECKS_QUEUE) private readonly sslQueue: Queue<SslCheckJob>,
    @Inject(CHECKS_CONNECTION) private readonly connection: Redis,
    @Inject(MONITORING_DB) private readonly db: PrismaClient,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    await this.sslQueue.close();
    this.connection.disconnect();
    await this.db.$disconnect();
  }
}

@Module({})
export class MonitoringModule {
  static configure(
    env: Env,
    logger: ReturnType<typeof createLogger>,
    metrics: ReturnType<typeof createMetrics>,
  ): DynamicModule {
    const connection = createQueueConnection(env.REDIS_URL, false);
    connection.on('error', () => logger.error('Checks Redis connection error'));
    const queue = new Queue<CheckJob>(QUEUE_NAMES.CHECKS, {
      connection,
      prefix: QUEUE_PREFIX,
      defaultJobOptions: { removeOnComplete: 100, removeOnFail: 100 },
    });
    queue.on('error', () => logger.error('Checks queue error'));
    const sslQueue = new Queue<SslCheckJob>(QUEUE_NAMES.SSL_CHECKS, {
      connection,
      prefix: QUEUE_PREFIX,
      defaultJobOptions: { removeOnComplete: 100, removeOnFail: 100 },
    });
    sslQueue.on('error', () => logger.error('SSL checks queue error'));
    return {
      module: MonitoringModule,
      controllers: [MonitoringReadController],
      providers: [
        { provide: CHECKS_QUEUE, useValue: queue },
        { provide: SSL_CHECKS_QUEUE, useValue: sslQueue },
        { provide: CHECKS_CONNECTION, useValue: connection },
        {
          provide: MONITORING_DB,
          useValue: createPrismaClient({ connectionString: env.DATABASE_URL }),
        },
        SchedulerService,
        SslScheduleRecovery,
        MonitoringReadService,
        { provide: REALTIME_ENV, useValue: env },
        { provide: REALTIME_LOGGER, useValue: logger },
        { provide: REALTIME_METRICS, useValue: metrics },
        { provide: REALTIME_PROJECT_ACCESS, useClass: MonitoringProjectAccess },
        RealtimeGateway,
        QueueCleanup,
      ],
      exports: [CHECKS_QUEUE],
    };
  }
}
