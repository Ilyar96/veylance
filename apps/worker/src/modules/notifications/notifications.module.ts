import {
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  QUEUE_NAMES,
  type DeliveryJob,
  type NotificationEvent,
  type TestJob,
} from '@veylance/contracts';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import {
  type createLogger,
  type createEmailCounter,
  type createNotificationCounter,
  type createJobFailureCounter,
  type createJobCompletionCounter,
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
type NotificationCounter = ReturnType<typeof createNotificationCounter>;

export function instrumentSender<T extends unknown[]>(
  sender: (...args: T) => Promise<void>,
  counter: NotificationCounter,
  channel: 'email' | 'telegram',
): (...args: T) => Promise<void> {
  return async (...args) => {
    try {
      await sender(...args);
    } catch (error) {
      counter.inc({ channel, outcome: 'failed' });
      throw error;
    }
    counter.inc({ channel, outcome: 'sent' });
  };
}

export async function processQueuedNotification(
  job: Job<DeliveryJob | TestJob | NotificationEvent>,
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
  private readonly sslWorker;
  private readonly telegram;

  constructor(
    env: Env,
    logger: Logger,
    counter: EmailCounter,
    notificationCounter: NotificationCounter,
    failures: ReturnType<typeof createJobFailureCounter>,
    completions: ReturnType<typeof createJobCompletionCounter>,
  ) {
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
    const send = instrumentSender(
      createEmailSender(env, counter),
      notificationCounter,
      'email',
    );
    const sendTelegram = instrumentSender(
      createTelegramSender(env),
      notificationCounter,
      'telegram',
    );
    this.telegram = new TelegramPollingService(
      env,
      this.db,
      createQueueConnection(env.REDIS_URL, false),
      logger,
    );
    this.telegram.start();
    this.worker = new Worker<DeliveryJob | TestJob | NotificationEvent>(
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
    this.sslWorker = new Worker<NotificationEvent>(
      QUEUE_NAMES.SSL_EVENTS,
      (job, token) =>
        processQueuedNotification(
          job,
          token,
          this.db,
          this.queue,
          send,
          sendTelegram,
        ),
      { connection: this.connection, prefix: QUEUE_PREFIX },
    );
    this.sslWorker.on('error', () => logger.error('SSL events worker error'));
    this.sslWorker.on('completed', () =>
      completions.inc({ queue: QUEUE_NAMES.SSL_EVENTS }),
    );
    this.sslWorker.on('failed', (job, error) => {
      failures.inc({ queue: QUEUE_NAMES.SSL_EVENTS });
      logger.error(
        {
          jobId: job?.id,
          correlationId: job?.data?.correlationId,
          error: error.message,
        },
        'SSL event failed',
      );
    });
    this.connection.on('error', () =>
      logger.error('Notifications Redis connection error'),
    );
    this.producer.on('error', () =>
      logger.error('Delivery Redis connection error'),
    );
    this.queue.on('error', () => logger.error('Delivery queue error'));
    this.worker.on('error', () => logger.error('Notifications worker error'));
    this.worker.on('completed', () =>
      completions.inc({ queue: QUEUE_NAMES.NOTIFICATIONS }),
    );
    this.worker.on('failed', (job, error) => {
      failures.inc({ queue: QUEUE_NAMES.NOTIFICATIONS });
      logger.error(
        {
          jobId: job?.id,
          correlationId: job?.data?.correlationId,
          error: error.message,
        },
        'Notification failed',
      );
    });
    this.worker.on('stalled', (jobId) =>
      logger.warn({ jobId }, 'Notification stalled'),
    );
  }

  async onModuleDestroy() {
    await this.telegram.close();
    await this.sslWorker.close();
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
    notificationCounter: NotificationCounter,
    failures: ReturnType<typeof createJobFailureCounter>,
    completions: ReturnType<typeof createJobCompletionCounter>,
  ): DynamicModule {
    return {
      module: NotificationsModule,
      providers: [
        {
          provide: NotificationsProcessor,
          useValue: new NotificationsProcessor(
            env,
            logger,
            counter,
            notificationCounter,
            failures,
            completions,
          ),
        },
      ],
    };
  }
}
