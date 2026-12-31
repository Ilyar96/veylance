import { QUEUE_NAMES } from '@veylance/contracts';
import {
  createQueueConnection,
  createQueueDepthGauge,
  QUEUE_PREFIX,
  type createLogger,
  type createMetrics,
} from '@veylance/observability';
import { Queue } from 'bullmq';
import type { Env } from '../../config/env.js';

const states = ['wait', 'active', 'delayed', 'failed'] as const;

export class QueueMetrics {
  private readonly connection;
  private readonly queues;

  constructor(
    env: Env,
    logger: ReturnType<typeof createLogger>,
    metrics: ReturnType<typeof createMetrics>,
  ) {
    this.connection = createQueueConnection(env.REDIS_URL, false);
    this.connection.on('error', () =>
      logger.error('Queue metrics Redis connection error'),
    );
    this.queues = Object.values(QUEUE_NAMES).map((name) => {
      const queue = new Queue(name, {
        connection: this.connection,
        prefix: QUEUE_PREFIX,
      });
      queue.on('error', () =>
        logger.error({ queue: name }, 'Queue metrics error'),
      );
      return queue;
    });
    createQueueDepthGauge(metrics, async () => {
      const results = await Promise.all(
        this.queues.map(async (queue) => {
          const counts = await queue.getJobCounts(...states);
          return states.map((state) => {
            const count = counts[state];
            if (typeof count !== 'number')
              throw new Error(`Missing ${state} count for queue ${queue.name}`);
            return { queue: queue.name, state, count };
          });
        }),
      );
      return results.flat();
    });
  }

  async close(): Promise<void> {
    await Promise.all(this.queues.map((queue) => queue.close()));
    this.connection.disconnect();
  }
}
