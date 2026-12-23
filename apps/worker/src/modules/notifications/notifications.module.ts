import {
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  QUEUE_NAMES,
  type DeliveryJob,
  type IncidentEvent,
  type TestJob,
} from '@veylance/contracts';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import {
  type createLogger,
  type createEmailCounter,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { DelayedError, Queue, Worker, type Job } from 'bullmq';
import type { Env } from '../../config/env.js';
import { createEmailSender } from './email.js';
import { processNotification } from './process-notification.js';
import {
  createTelegramSender,
  TelegramPollingService,
  TelegramRetryableError,
} from './telegram.js';

type Logger = ReturnType<typeof createLogger>;
type EmailCounter = ReturnType<typeof createEmailCounter>;

export async function processQueuedNotification(
  job: Job<DeliveryJob | TestJob | IncidentEvent>,
  token: string | undefined,
  db: PrismaClient,
  queue: Queue<DeliveryJob>,
  sendEmail: ReturnType<typeof createEmailSender>,
  sendTelegram: ReturnType<typeof createTelegramSender>,
) {
  try {
    await processNotification(job, db, queue, sendEmail, sendTelegram);
  } catch (error) {
    if (
      error instanceof TelegramRetryableError &&
      error.retryAfterSeconds !== undefined
    ) {
      await job.moveToDelayed(
        Date.now() + Math.ceil(error.retryAfterSeconds * 1000),
        token,
      );
      throw new DelayedError();
    }
    throw error;
  }
}

class NotificationsProcessor implements OnModuleDestroy {
  private readonly connection;
  private readonly producer;
  private readonly db;
  private readonly queue;
  private readonly worker;
  private readonly telegram;

  constructor(env: Env, logger: Logger, counter: EmailCounter) {
    this.db = createPrismaClient({ connectionString: env.DATABASE_URL });
    this.connection = createQueueConnection(env.REDIS_URL, true);
    this.producer = createQueueConnection(env.REDIS_URL, false);
    this.queue = new Queue<DeliveryJob>(QUEUE_NAMES.NOTIFICATIONS, {
      connection: this.producer,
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
    const send = createEmailSender(env, counter);
    const sendTelegram = createTelegramSender(env);
    this.telegram = new TelegramPollingService(
      env,
      this.db,
      createQueueConnection(env.REDIS_URL, false),
      logger,
    );
    this.telegram.start();
    this.worker = new Worker<DeliveryJob | TestJob | IncidentEvent>(
      QUEUE_NAMES.NOTIFICATIONS,
      (job, token) =>
        processQueuedNotification(
          job,
          token,
          this.db,
          this.queue,
          send,
          sendTelegram,
        ),
      {
        connection: this.connection,
        prefix: QUEUE_PREFIX,
        limiter: { max: 30, duration: 1000 },
      },
    );
    this.connection.on('error', () =>
      logger.error('Notifications Redis connection error'),
    );
    this.producer.on('error', () =>
      logger.error('Delivery Redis connection error'),
    );
    this.queue.on('error', () => logger.error('Delivery queue error'));
    this.worker.on('error', () => logger.error('Notifications worker error'));
    this.worker.on('failed', (job, error) =>
      logger.error(
        {
          jobId: job?.id,
          correlationId: job?.data?.correlationId,
          error: error.message,
        },
        'Notification failed',
      ),
    );
    this.worker.on('stalled', (jobId) =>
      logger.warn({ jobId }, 'Notification stalled'),
    );
  }

  async onModuleDestroy() {
    await this.telegram.close();
    await this.worker.close();
    await this.queue.close();
    this.connection.disconnect();
    this.producer.disconnect();
    await this.db.$disconnect();
  }
}

@Module({})
export class NotificationsModule {
  static configure(
    env: Env,
    logger: Logger,
    counter: EmailCounter,
  ): DynamicModule {
    return {
      module: NotificationsModule,
      providers: [
        {
          provide: NotificationsProcessor,
          useValue: new NotificationsProcessor(env, logger, counter),
        },
      ],
    };
  }
}
