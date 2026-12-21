import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger, QUEUE_PREFIX } from '@veylance/observability';
import { parseEnv } from '../../config/env.js';
import { ChecksModule } from './checks.module.js';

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

  beforeEach(() => {
    mocks.workers.length = 0;
    mocks.queues.length = 0;
    mocks.options.length = 0;
    logs = [];
    ChecksModule.configure(
      env,
      createLogger('info', { write: (line) => logs.push(line) }),
    );
  });

  it('logs failed jobs with their correlation ID and worker errors', () => {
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
});
