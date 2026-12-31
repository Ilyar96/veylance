import {
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  QUEUE_NAMES,
  REALTIME_CHANNEL,
  type CheckCompleted,
  type IncidentEvent,
} from '@veylance/contracts';
import { createPrismaClient } from '@veylance/db';
import {
  createLogger,
  type createJobFailureCounter,
  type createJobCompletionCounter,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { Queue, Worker } from 'bullmq';
import type { Env } from '../../config/env.js';
import { processIncident } from './process-incident.js';

type Logger = ReturnType<typeof createLogger>;

class IncidentsProcessor implements OnModuleDestroy {
  private readonly connection;
  private readonly producerConnection;
  private readonly db;
  private readonly notifications;
  private readonly eventsWorker;

  constructor(
    env: Env,
    logger: Logger,
    failures: ReturnType<typeof createJobFailureCounter>,
    completions: ReturnType<typeof createJobCompletionCounter>,
  ) {
    this.connection = createQueueConnection(env.REDIS_URL, true);
    this.producerConnection = createQueueConnection(env.REDIS_URL, false);
    this.connection.on('error', () =>
      logger.error('Incidents Redis connection error'),
    );
    this.producerConnection.on('error', () =>
      logger.error('Notifications Redis connection error'),
    );
    this.db = createPrismaClient({ connectionString: env.DATABASE_URL });
    this.notifications = new Queue<IncidentEvent>(QUEUE_NAMES.NOTIFICATIONS, {
      connection: this.producerConnection,
      prefix: QUEUE_PREFIX,
      defaultJobOptions: {
        attempts: env.NOTIFICATION_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: env.NOTIFICATION_BACKOFF_MS,
          jitter: env.NOTIFICATION_BACKOFF_JITTER,
        },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    });
    this.notifications.on('error', (error) =>
      logger.error({ error: error.message }, 'Notifications queue error'),
    );
    this.eventsWorker = new Worker<CheckCompleted>(
      QUEUE_NAMES.EVENTS,
      (job) =>
        processIncident(job.data, this.db, {
          add: async (name, data, options) => {
            const result = await this.notifications.add(name, data, options);
            await this.producerConnection.publish(
              REALTIME_CHANNEL,
              JSON.stringify(data),
            );
            return result;
          },
        }),
      { connection: this.connection, prefix: QUEUE_PREFIX },
    );
    this.eventsWorker.on('error', (error) =>
      logger.error({ error: error.message }, 'Events worker error'),
    );
    this.eventsWorker.on('completed', () =>
      completions.inc({ queue: QUEUE_NAMES.EVENTS }),
    );
    this.eventsWorker.on('failed', (job, error) => {
      failures.inc({ queue: QUEUE_NAMES.EVENTS });
      logger.error(
        {
          jobId: job?.id,
          correlationId: job?.data?.correlationId,
          error: error.message,
        },
        'Events job failed',
      );
    });
    this.eventsWorker.on('stalled', (jobId) =>
      logger.warn({ jobId }, 'Events job stalled'),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.eventsWorker.close();
    await this.notifications.close();
    await this.db.$disconnect();
    this.connection.disconnect();
    this.producerConnection.disconnect();
  }
}

@Module({})
export class IncidentsModule {
  static configure(
    env: Env,
    logger: Logger,
    failures: ReturnType<typeof createJobFailureCounter>,
    completions: ReturnType<typeof createJobCompletionCounter>,
  ): DynamicModule {
    return {
      module: IncidentsModule,
      providers: [
        {
          provide: IncidentsProcessor,
          useValue: new IncidentsProcessor(env, logger, failures, completions),
        },
      ],
    };
  }
}
