import { EventEmitter } from 'node:events';
import { QUEUE_NAMES } from '@veylance/contracts';
import { createLogger, createMetrics } from '@veylance/observability';
import { describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../../config/env.js';
import { QueueMetrics } from './queue-metrics.js';

const mocks = vi.hoisted(() => ({
  counts: vi.fn(),
  close: vi.fn(),
  disconnect: vi.fn(),
}));

vi.mock('@veylance/observability', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@veylance/observability')>();
  return {
    ...original,
    createQueueConnection: () =>
      Object.assign(new EventEmitter(), { disconnect: mocks.disconnect }),
  };
});

vi.mock('bullmq', () => ({
  Queue: class extends EventEmitter {
    constructor(readonly name: string) {
      super();
    }
    getJobCounts = mocks.counts;
    close = mocks.close;
  },
}));

describe('queue metrics', () => {
  it('collects all queue states and propagates collection errors', async () => {
    mocks.counts.mockResolvedValue({
      wait: 2,
      active: 1,
      delayed: 3,
      failed: 4,
    });
    const registry = createMetrics('worker');
    const collector = new QueueMetrics(
      parseEnv({
        DATABASE_URL: 'postgresql://localhost/db',
        REDIS_URL: 'redis://localhost',
      }),
      createLogger('silent'),
      registry,
    );
    try {
      const output = await registry.metrics();
      for (const queue of Object.values(QUEUE_NAMES)) {
        expect(output).toContain(
          `veylance_queue_jobs{queue="${queue}",state="wait",application="worker"} 2`,
        );
      }
      expect(mocks.counts).toHaveBeenCalledTimes(
        Object.keys(QUEUE_NAMES).length,
      );
      mocks.counts.mockRejectedValueOnce(new Error('redis unavailable'));
      await expect(registry.metrics()).rejects.toThrow('redis unavailable');
    } finally {
      await collector.close();
    }
  });
});
