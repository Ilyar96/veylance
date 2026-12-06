import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckCompleted, CheckJob } from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { UnrecoverableError } from 'bullmq';
import { checkHttpMonitor } from './classify-check.js';
import { processCheck } from './process-check.js';
import { parseEnv } from '../../config/env.js';

vi.mock('./classify-check.js', () => ({ checkHttpMonitor: vi.fn() }));

const id = '550e8400-e29b-41d4-a716-446655440000';
const env = parseEnv({
  DATABASE_URL: 'postgresql://localhost/db',
  REDIS_URL: 'redis://localhost',
});
const data: CheckJob = {
  monitor: {
    id,
    projectId: id,
    name: 'Site',
    url: 'https://example.com',
    method: 'GET',
    intervalSeconds: 30,
    timeoutSeconds: 10,
    expectedStatusCodes: [200],
    headers: {},
    body: null,
    keyword: null,
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  projectId: id,
  ownerId: id,
  correlationId: 'request-id',
  isRecheck: false,
};

function setup() {
  let saved: Record<string, unknown> | null = null;
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    deletedMonitor: { findUnique: vi.fn().mockResolvedValue(null) },
    checkResult: {
      createMany: vi.fn(
        ({ data: rows }: { data: Record<string, unknown>[] }) => {
          saved ??= rows[0] ?? null;
          return Promise.resolve();
        },
      ),
      findUniqueOrThrow: vi.fn(() => Promise.resolve(saved)),
    },
  };
  const db = {
    checkResult: { findUnique: vi.fn(() => Promise.resolve(saved)) },
    $transaction: vi.fn((fn: (value: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const job = {
    data: { ...data },
    updateData: vi.fn((next: CheckJob) => {
      job.data = next;
      return Promise.resolve();
    }),
  };
  const events = {
    add: vi
      .fn<
        (
          name: string,
          event: CheckCompleted,
          options: { jobId: string },
        ) => Promise<void>
      >()
      .mockResolvedValue(undefined),
  };
  return {
    tx,
    db,
    job,
    events,
    run: () => processCheck(job, db as unknown as PrismaClient, events, env),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(checkHttpMonitor).mockResolvedValue({
    measurement: {
      statusCode: 500,
      keywordFound: true,
      timings: { dns: 1, tcp: 2, tls: null, ttfb: 3, total: 6 },
    },
    classification: { status: 'down', reason: 'status' },
  });
});

describe('check processor', () => {
  it('completes a failed site and publishes its persisted result', async () => {
    const test = setup();
    await test.run();
    const [name, event, options] = test.events.add.mock.calls[0]!;
    expect(name).toBe('check.completed');
    expect(event).toMatchObject({
      status: 'down',
      reason: 'status',
      statusCode: 500,
    });
    expect(options.jobId).toMatch(new RegExp(`^${id}-\\d+$`));
    expect(test.tx.checkResult.createMany).toHaveBeenCalledTimes(1);
  });

  it('propagates database failures and reuses the result after publication fails', async () => {
    const test = setup();
    test.db.$transaction.mockRejectedValueOnce(
      new Error('database unavailable'),
    );
    await expect(test.run()).rejects.toThrow('database unavailable');
    const checkedAt = test.job.data.checkedAt;
    test.events.add.mockRejectedValueOnce(new Error('redis unavailable'));
    await expect(test.run()).rejects.toThrow('redis unavailable');
    await test.run();
    expect(test.job.data.checkedAt).toBe(checkedAt);
    expect(test.tx.checkResult.createMany).toHaveBeenCalledTimes(1);
    expect(test.events.add.mock.calls[0]).toEqual(
      test.events.add.mock.calls[1],
    );
  });

  it('rejects invalid data without allowing a retry', async () => {
    const test = setup();
    test.job.data.correlationId = '';
    await expect(test.run()).rejects.toBeInstanceOf(UnrecoverableError);
    expect(test.db.checkResult.findUnique).not.toHaveBeenCalled();
  });

  it('does not recreate state or publish after a monitor is deleted', async () => {
    const test = setup();
    test.tx.deletedMonitor.findUnique.mockResolvedValue({ monitorId: id });
    await test.run();
    expect(test.tx.checkResult.createMany).not.toHaveBeenCalled();
    expect(test.events.add).not.toHaveBeenCalled();
  });
});
