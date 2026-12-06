import {
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import { CheckJobSchema, QUEUE_NAMES } from '@veylance/contracts';
import {
  createLogger,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { Worker } from 'bullmq';
import type { Env } from '../../config/env.js';

type Logger = ReturnType<typeof createLogger>;

class ChecksProcessor implements OnModuleDestroy {
  private readonly connection;
  private readonly worker;

  constructor(env: Env, logger: Logger) {
    this.connection = createQueueConnection(env.REDIS_URL, true);
    this.connection.on('error', () =>
      logger.error('Checks Redis connection error'),
    );
    this.worker = new Worker(
      QUEUE_NAMES.CHECKS,
      (job) => {
        const result = CheckJobSchema.safeParse(job.data);
        if (!result.success) throw new Error('Invalid check job data');
        const data = result.data;
        logger.info(
          {
            jobId: job.id,
            monitorId: data.monitor.id,
            projectId: data.projectId,
            ownerId: data.ownerId,
            correlationId: data.correlationId,
            isRecheck: data.isRecheck,
          },
          'Check job received',
        );
        return Promise.resolve();
      },
      { connection: this.connection, prefix: QUEUE_PREFIX },
    );
    this.worker.on('error', () => logger.error('Checks worker error'));
    this.worker.on('failed', (job, error) =>
      logger.error(
        { jobId: job?.id, error: error.message },
        'Check job failed',
      ),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker.close();
    this.connection.disconnect();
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
