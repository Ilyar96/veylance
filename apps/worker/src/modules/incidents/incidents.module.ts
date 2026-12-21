import {
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  IncidentEventSchema,
  QUEUE_NAMES,
  type CheckCompleted,
  type IncidentEvent,
} from '@veylance/contracts';
import { createPrismaClient } from '@veylance/db';
import {
  createLogger,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import type { Env } from '../../config/env.js';
import { processIncident } from './process-incident.js';

type Logger = ReturnType<typeof createLogger>;

class IncidentsProcessor implements OnModuleDestroy {
  private readonly connection;
  private readonly producerConnection;
  private readonly db;
  private readonly notifications;
  private readonly eventsWorker;
  private readonly notificationsWorker;

  constructor(env: Env, logger: Logger) {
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
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    });
    this.notifications.on('error', (error) =>
      logger.error({ error: error.message }, 'Notifications queue error'),
    );
    this.eventsWorker = new Worker<CheckCompleted>(
      QUEUE_NAMES.EVENTS,
      (job) => processIncident(job.data, this.db, this.notifications),
      { connection: this.connection, prefix: QUEUE_PREFIX },
    );
    this.notificationsWorker = new Worker<IncidentEvent>(
      QUEUE_NAMES.NOTIFICATIONS,
      (job) => {
        const event = IncidentEventSchema.safeParse(job.data);
        if (!event.success)
          throw new UnrecoverableError('Invalid notification data');
        logger.info(
          {
            jobId: job.id,
            incidentId: event.data.incidentId,
            type: event.data.type,
            correlationId: event.data.correlationId,
          },
          'Incident notification received',
        );
        return Promise.resolve();
      },
      { connection: this.connection, prefix: QUEUE_PREFIX },
    );
    for (const [worker, name] of [
      [this.eventsWorker, 'Events'],
      [this.notificationsWorker, 'Notifications'],
    ] as const) {
      worker.on('error', (error) =>
        logger.error({ error: error.message }, `${name} worker error`),
      );
      worker.on('failed', (job, error) =>
        logger.error(
          {
            jobId: job?.id,
            correlationId: job?.data?.correlationId,
            error: error.message,
          },
          `${name} job failed`,
        ),
      );
      worker.on('stalled', (jobId) =>
        logger.warn({ jobId }, `${name} job stalled`),
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([
      this.eventsWorker.close(),
      this.notificationsWorker.close(),
    ]);
    await this.notifications.close();
    await this.db.$disconnect();
    this.connection.disconnect();
    this.producerConnection.disconnect();
  }
}

@Module({})
export class IncidentsModule {
  static configure(env: Env, logger: Logger): DynamicModule {
    return {
      module: IncidentsModule,
      providers: [
        {
          provide: IncidentsProcessor,
          useValue: new IncidentsProcessor(env, logger),
        },
      ],
    };
  }
}
