import {
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  QUEUE_NAMES,
  type SslCheckJob,
  type SslExpiring,
} from '@veylance/contracts';
import { createPrismaClient } from '@veylance/db';
import {
  createLogger,
  type createSslCounter,
  type createJobFailureCounter,
  type createJobCompletionCounter,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { Queue, Worker } from 'bullmq';
import type { Env } from '../../config/env.js';
import { processSsl } from './process-ssl.js';

type Logger = ReturnType<typeof createLogger>;
type SslCounter = ReturnType<typeof createSslCounter>;

class SslProcessor implements OnModuleDestroy {
  private readonly connection;
  private readonly producerConnection;
  private readonly db;
  private readonly events;
  private readonly worker;

  constructor(
    env: Env,
    logger: Logger,
    counter: SslCounter,
    failures: ReturnType<typeof createJobFailureCounter>,
    completions: ReturnType<typeof createJobCompletionCounter>,
  ) {
    this.connection = createQueueConnection(env.REDIS_URL, true);
    this.producerConnection = createQueueConnection(env.REDIS_URL, false);
    this.connection.on('error', () =>
      logger.error('SSL worker Redis connection error'),
    );
    this.producerConnection.on('error', () =>
      logger.error('SSL events Redis connection error'),
    );
    this.db = createPrismaClient({ connectionString: env.DATABASE_URL });
    this.events = new Queue<SslExpiring>(QUEUE_NAMES.SSL_EVENTS, {
      connection: this.producerConnection,
      prefix: QUEUE_PREFIX,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    });
    this.events.on('error', (error) =>
      logger.error({ error: error.message }, 'SSL events queue error'),
    );
    this.worker = new Worker<SslCheckJob>(
      QUEUE_NAMES.SSL_CHECKS,
      (job) =>
        processSsl(job, this.db, this.events, env, (outcome) =>
          counter.inc({ outcome }),
        ),
      {
        connection: this.connection,
        prefix: QUEUE_PREFIX,
        lockDuration: 310_000,
        concurrency: env.CHECK_CONCURRENCY,
        limiter: {
          max: env.CHECK_RATE_LIMIT_MAX,
          duration: env.CHECK_RATE_LIMIT_DURATION_MS,
        },
      },
    );
    this.worker.on('error', (error) =>
      logger.error({ error: error.message }, 'SSL worker error'),
    );
    this.worker.on('completed', () =>
      completions.inc({ queue: QUEUE_NAMES.SSL_CHECKS }),
    );
    this.worker.on('failed', (job, error) => {
      failures.inc({ queue: QUEUE_NAMES.SSL_CHECKS });
      logger.error(
        {
          jobId: job?.id,
          correlationId: job?.data?.correlationId,
          error: error.message,
        },
        'SSL job failed',
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker.close();
    await this.events.close();
    await this.db.$disconnect();
    this.connection.disconnect();
    this.producerConnection.disconnect();
  }
}

@Module({})
export class SslModule {
  static configure(
    env: Env,
    logger: Logger,
    counter: SslCounter,
    failures: ReturnType<typeof createJobFailureCounter>,
    completions: ReturnType<typeof createJobCompletionCounter>,
  ): DynamicModule {
    return {
      module: SslModule,
      providers: [
        {
          provide: SslProcessor,
          useValue: new SslProcessor(
            env,
            logger,
            counter,
            failures,
            completions,
          ),
        },
      ],
    };
  }
}
