import { Module, type DynamicModule } from '@nestjs/common';
import { QUEUE_NAMES, type TestJob } from '@veylance/contracts';
import { createPrismaClient } from '@veylance/db';
import {
  type createLogger,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { Queue } from 'bullmq';
import type { Env } from '../../config/env.js';
import { ChannelsController } from './channels.controller.js';
import { ChannelsService } from './channels.service.js';

@Module({})
export class NotificationsModule {
  static configure(
    env: Env,
    logger: ReturnType<typeof createLogger>,
  ): DynamicModule {
    const db = createPrismaClient({ connectionString: env.DATABASE_URL });
    const connection = createQueueConnection(env.REDIS_URL, false);
    connection.on('error', () =>
      logger.error('Notifications Redis connection error'),
    );
    const queue = new Queue<TestJob>(QUEUE_NAMES.NOTIFICATIONS, {
      connection,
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
    queue.on('error', () => logger.error('Notifications queue error'));
    return {
      module: NotificationsModule,
      controllers: [ChannelsController],
      providers: [
        {
          provide: ChannelsService,
          useValue: new ChannelsService(db, queue, env),
        },
        {
          provide: 'NOTIFICATIONS_CLEANUP',
          useValue: {
            async onModuleDestroy() {
              await queue.close();
              connection.disconnect();
              await db.$disconnect();
            },
          },
        },
      ],
    };
  }
}
