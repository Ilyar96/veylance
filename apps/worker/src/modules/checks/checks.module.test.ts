import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCheckMetrics,
  createJobFailureCounter,
  createJobCompletionCounter,
  createLogger,
  createMetrics,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { parseEnv } from '../../config/env.js';
import { ChecksModule, recordScheduleLag } from './checks.module.js';

const mocks = vi.hoisted(() => ({
  workers: [] as { emit: (event: string, ...args: unknown[]) => boolean }[],
  queues: [] as { getJob: ReturnType<typeof vi.fn> }[],
  options: [] as Record<string, unknown>[],
}));

vi.mock('@veylance/db', () => ({
  createPrismaClient: () => ({ $disconnect: vi.fn() }),
}));

vi.mock('@veylance/observability', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@veylance/observability')>();
  return {
    ...original,
    createQueueConnection: () =>
      Object.assign(new EventEmitter(), { disconnect: vi.fn() }),
  };
});

vi.mock('bullmq', () => ({
  Queue: class extends EventEmitter {
    getJob = vi.fn();
    close = vi.fn();

    constructor() {
      super();
      mocks.queues.push(this);
    }
  },
  Worker: class extends EventEmitter {
    close = vi.fn();

    constructor(
      _name: string,
      _processor: unknown,
      options: Record<string, unknown>,
    ) {
      super();
      mocks.workers.push(this);
      mocks.options.push(options);
    }
  },
  UnrecoverableError: class extends Error {},
}));

const env = parseEnv({
  DATABASE_URL: 'postgresql://localhost/db',
  REDIS_URL: 'redis://localhost',
});

describe('worker diagnostics', () => {
  let logs: string[];
  let registry: ReturnType<typeof createMetrics>;

  beforeEach(() => {
    mocks.workers.length = 0;
    mocks.queues.length = 0;
    mocks.options.length = 0;
    logs = [];
    registry = createMetrics();
    ChecksModule.configure(
      env,
      createLogger('info', { write: (line) => logs.push(line) }),
      createCheckMetrics(registry),
      createJobFailureCounter(registry),
      createJobCompletionCounter(registry),
    );
  });

  it('records and logs failed jobs with their correlation ID and worker errors', async () => {
    mocks.workers[0]!.emit(
      'failed',
      { id: 'check-1', data: { correlationId: 'request-1' } },
      new Error('failed'),
    );
    mocks.workers[0]!.emit('error', new Error('worker error'));
    const records = logs.map(
      (line) => JSON.parse(line) as Record<string, unknown>,
    );
    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          jobId: 'check-1',
          correlationId: 'request-1',
          error: 'failed',
        }),
        expect.objectContaining({ error: 'worker error' }),
      ]),
    );
    expect(await registry.metrics()).toContain(
      'veylance_job_failures_total{queue="checks"} 1',
    );
  });

  it('counts completed jobs', async () => {
    mocks.workers[0]!.emit('completed');
    expect(await registry.metrics()).toContain(
      'veylance_job_completions_total{queue="checks"} 1',
    );
  });

  it('loads the stalled job correlation', async () => {
    mocks.queues[0]!.getJob.mockResolvedValue({
      data: { correlationId: 'request-2' },
    });

    mocks.workers[0]!.emit('stalled', 'check-2');
    await vi.waitFor(() => expect(logs).toHaveLength(2));
    const records = logs.map(
      (line) => JSON.parse(line) as Record<string, unknown>,
    );
    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          jobId: 'check-2',
          correlationId: 'request-2',
        }),
      ]),
    );
  });

  it('reports a stalled job lookup error', async () => {
    mocks.queues[0]!.getJob.mockRejectedValue(new Error('redis unavailable'));
    mocks.workers[0]!.emit('stalled', 'check-2');
    await vi.waitFor(() => expect(logs).toHaveLength(2));
    const records = logs.map(
      (line) => JSON.parse(line) as Record<string, unknown>,
    );
    expect(records).toContainEqual(
      expect.objectContaining({
        jobId: 'check-2',
        error: 'redis unavailable',
      }),
    );
  });

  it('configures a renewable lock longer than the maximum HTTP timeout', () => {
    expect(mocks.options[0]).toMatchObject({
      prefix: QUEUE_PREFIX,
      lockDuration: 310_000,
      stalledInterval: 30_000,
    });
  });

  it('records scheduler lag once, excluding retries and non-periodic jobs', async () => {
    const registry = createMetrics();
    const metrics = createCheckMetrics(registry);
    const logger = createLogger('silent');
    recordScheduleLag(
      {
        id: 'repeat:scheduler:1100',
        repeatJobKey: 'scheduler',
        attemptsMade: 0,
        processedOn: 1600,
      },
      metrics,
      logger,
    );
    recordScheduleLag(
      {
        id: 'repeat:scheduler:1100',
        repeatJobKey: 'scheduler',
        attemptsMade: 1,
        processedOn: 3000,
      },
      metrics,
      logger,
    );
    recordScheduleLag(
      {
        id: 'ordinary',
        repeatJobKey: undefined,
        attemptsMade: 0,
        processedOn: 3000,
      },
      metrics,
      logger,
    );
    const output = await registry.metrics();
    expect(output).toContain('veylance_check_schedule_lag_seconds_count 1');
    expect(output).toContain('veylance_check_schedule_lag_seconds_sum 0.5');
  });

  it('logs an unrecognized scheduler job ID without recording a bogus delay', async () => {
    const registry = createMetrics();
    const logs: string[] = [];
    recordScheduleLag(
      {
        id: 'unexpected',
        repeatJobKey: 'scheduler',
        attemptsMade: 0,
        processedOn: 3000,
      },
      createCheckMetrics(registry),
      createLogger('warn', { write: (line) => logs.push(line) }),
    );
    expect(logs.join('')).toContain('Cannot determine scheduled check time');
    expect(await registry.metrics()).toContain(
      'veylance_check_schedule_lag_seconds_count 0',
    );
  });
});
