import {
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  CheckCompletedSchema,
  QUEUE_NAMES,
  type CheckCompleted,
  type CheckJob,
} from '@veylance/contracts';
import { createPrismaClient } from '@veylance/db';
import {
  createLogger,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import type { Env } from '../../config/env.js';
import { processCheck } from './process-check.js';

type Logger = ReturnType<typeof createLogger>;

class ChecksProcessor implements OnModuleDestroy {
  private readonly connection;
  private readonly producerConnection;
  private readonly db;
  private readonly checks;
  private readonly events;
  private readonly worker;
  private readonly eventsWorker;

  constructor(env: Env, logger: Logger) {
    this.connection = createQueueConnection(env.REDIS_URL, true);
    this.producerConnection = createQueueConnection(env.REDIS_URL, false);
    this.connection.on('error', () =>
      logger.error('Worker Redis connection error'),
    );
    this.producerConnection.on('error', () =>
      logger.error('Events Redis connection error'),
    );
    this.db = createPrismaClient({ connectionString: env.DATABASE_URL });
    this.checks = new Queue<CheckJob>(QUEUE_NAMES.CHECKS, {
      connection: this.producerConnection,
      prefix: QUEUE_PREFIX,
    });
    this.checks.on('error', (error) =>
      logger.error({ error: error.message }, 'Checks queue error'),
    );
    this.events = new Queue<CheckCompleted>(QUEUE_NAMES.EVENTS, {
      connection: this.producerConnection,
      prefix: QUEUE_PREFIX,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    });
    this.events.on('error', () => logger.error('Events queue error'));
    this.worker = new Worker<CheckJob>(
      QUEUE_NAMES.CHECKS,
      (job) => processCheck(job, this.db, this.events, env, this.checks),
      {
        connection: this.connection,
        prefix: QUEUE_PREFIX,
        lockDuration: 310_000,
        stalledInterval: 30_000,
        concurrency: env.CHECK_CONCURRENCY,
        limiter: {
          max: env.CHECK_RATE_LIMIT_MAX,
          duration: env.CHECK_RATE_LIMIT_DURATION_MS,
        },
      },
    );
    this.eventsWorker = new Worker<CheckCompleted>(
      QUEUE_NAMES.EVENTS,
      (job) => {
        const event = CheckCompletedSchema.safeParse(job.data);
        if (!event.success) throw new UnrecoverableError('Invalid event data');
        logger.info(
          {
            jobId: job.id,
            monitorId: event.data.monitorId,
            status: event.data.status,
            correlationId: event.data.correlationId,
          },
          'Check completed event received',
        );
        return Promise.resolve();
      },
      { connection: this.connection, prefix: QUEUE_PREFIX },
    );
    this.worker.on('error', (error) =>
      logger.error({ error: error.message }, 'Checks worker error'),
    );
    this.eventsWorker.on('error', (error) =>
      logger.error({ error: error.message }, 'Events worker error'),
    );
    this.worker.on('failed', (job, error) =>
      logger.error(
        {
          jobId: job?.id,
          correlationId: job?.data?.correlationId,
          error: error.message,
        },
        'Check job failed',
      ),
    );
    this.eventsWorker.on('failed', (job, error) =>
      logger.error(
        {
          jobId: job?.id,
          correlationId: job?.data?.correlationId,
          error: error.message,
        },
        'Event job failed',
      ),
    );
    this.worker.on('stalled', (jobId) => {
      logger.warn({ jobId }, 'Check job stalled');
      void this.checks
        .getJob(jobId)
        .then((job) =>
          logger.warn(
            { jobId, correlationId: job?.data?.correlationId },
            'Stalled check job details',
          ),
        )
        .catch((error: unknown) =>
          logger.error(
            {
              jobId,
              error: error instanceof Error ? error.message : String(error),
            },
            'Could not load stalled check job',
          ),
        );
    });
    this.eventsWorker.on('stalled', (jobId) => {
      logger.warn({ jobId }, 'Event job stalled');
      void this.events
        .getJob(jobId)
        .then((job) =>
          logger.warn(
            { jobId, correlationId: job?.data?.correlationId },
            'Stalled event job details',
          ),
        )
        .catch((error: unknown) =>
          logger.error(
            {
              jobId,
              error: error instanceof Error ? error.message : String(error),
            },
            'Could not load stalled event job',
          ),
        );
    });
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.worker.close(), this.eventsWorker.close()]);
    await Promise.all([this.checks.close(), this.events.close()]);
    await this.db.$disconnect();
    this.connection.disconnect();
    this.producerConnection.disconnect();
  }
}

@Module({})
export class ChecksModule {
  static configure(env: Env, logger: Logger): DynamicModule {
    return {
      module: ChecksModule,
      providers: [
        {
          provide: ChecksProcessor,
          useValue: new ChecksProcessor(env, logger),
        },
      ],
    };
  }
}
