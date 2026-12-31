import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckCompleted, CheckJob } from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { createCheckMetrics, createMetrics } from '@veylance/observability';
import type { JobsOptions } from 'bullmq';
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

function setup(initialStatus?: string) {
  type Result = {
    checkedAt: Date;
    status: string;
    publishEvent: boolean;
    executionId: string | null;
  };
  type Confirmation = {
    checkedAt: Date;
    startedAt: Date;
    firstFailed: boolean;
    secondFailed: boolean;
  };
  const results = new Map<number, Result>();
  let confirmation: Confirmation | null = null;
  let state = initialStatus
    ? { status: initialStatus, checkedAt: new Date('2025-01-01T00:00:00Z') }
    : null;
  const tx = {
    $executeRaw: vi.fn(
      (strings: TemplateStringsArray, ...values: unknown[]) => {
        if (strings[0]?.includes('INSERT INTO monitoring.monitor_state')) {
          state = { status: String(values[3]), checkedAt: values[4] as Date };
        }
        return Promise.resolve(1);
      },
    ),
    deletedMonitor: { findUnique: vi.fn().mockResolvedValue(null) },
    monitorConfig: { findUnique: vi.fn().mockResolvedValue(null) },
    monitorState: { findUnique: vi.fn(() => Promise.resolve(state)) },
    checkResult: {
      findFirst: vi.fn(({ where }: { where: { executionId: string } }) =>
        Promise.resolve(
          [...results.values()].find(
            (value) => value.executionId === where.executionId,
          ) ?? null,
        ),
      ),
      findUnique: vi.fn(
        ({ where }: { where: { monitorId_checkedAt: { checkedAt: Date } } }) =>
          Promise.resolve(
            results.get(where.monitorId_checkedAt.checkedAt.getTime()) ?? null,
          ),
      ),
      create: vi.fn(({ data: value }: { data: Result }) => {
        results.set(value.checkedAt.getTime(), value);
        return Promise.resolve(value);
      }),
    },
    checkConfirmation: {
      findUnique: vi.fn(() => Promise.resolve(confirmation)),
      create: vi.fn(({ data: value }: { data: Confirmation }) => {
        confirmation = { ...value, firstFailed: false, secondFailed: false };
        return Promise.resolve(confirmation);
      }),
      update: vi.fn(({ data: value }: { data: Partial<Confirmation> }) => {
        if (!confirmation) throw new Error('Missing confirmation');
        confirmation = { ...confirmation, ...value };
        return Promise.resolve(confirmation);
      }),
      delete: vi.fn(() => {
        confirmation = null;
        return Promise.resolve();
      }),
    },
  };
  const db = {
    ...tx,
    $transaction: vi.fn((fn: (value: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const events = {
    add: vi
      .fn<
        (
          name: string,
          data: CheckCompleted,
          options: { jobId: string },
        ) => Promise<void>
      >()
      .mockResolvedValue(undefined),
  };
  const checks = {
    add: vi
      .fn<
        (name: string, data: CheckJob, options: JobsOptions) => Promise<void>
      >()
      .mockResolvedValue(undefined),
  };
  let nextJobId = 0;
  function makeJob(jobData: CheckJob) {
    const job = {
      id: String(++nextJobId),
      data: { ...jobData },
      updateData: vi.fn((next: CheckJob) => {
        job.data = next;
        return Promise.resolve();
      }),
    };
    return job;
  }
  async function run(job: ReturnType<typeof makeJob>) {
    await processCheck(job, db as unknown as PrismaClient, events, env, checks);
  }
  return { tx, db, events, checks, results, makeJob, run };
}

function result(status: 'up' | 'down') {
  vi.mocked(checkHttpMonitor).mockResolvedValue({
    measurement: {
      statusCode: status === 'up' ? 200 : 500,
      keywordFound: true,
      timings: { dns: 1, tcp: 2, tls: null, ttfb: 3, total: 6 },
    },
    classification:
      status === 'up'
        ? { status: 'up', reason: null }
        : { status: 'down', reason: 'status' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
  result('down');
});
afterEach(() => vi.useRealTimers());

describe('check processor', () => {
  it('confirms down only after both rechecks and reuses the saved result on retry', async () => {
    const test = setup();
    const original = test.makeJob(data);
    await test.run(original);
    expect(test.events.add).not.toHaveBeenCalled();
    expect(test.checks.add).toHaveBeenCalledTimes(2);
    expect(test.checks.add.mock.calls.map((call) => call[2].delay)).toEqual([
      10000, 20000,
    ]);
    const first = test.makeJob(test.checks.add.mock.calls[0]![1]);
    const second = test.makeJob(test.checks.add.mock.calls[1]![1]);
    vi.advanceTimersByTime(10000);
    await test.run(first);
    expect(test.events.add).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10000);
    await test.run(second);
    expect(test.events.add).toHaveBeenCalledTimes(1);
    expect(test.events.add.mock.calls[0]![1]).toMatchObject({ status: 'down' });
    await test.run(second);
    expect(test.results.size).toBe(3);
    expect(test.events.add.mock.calls[1]![2]).toEqual(
      test.events.add.mock.calls[0]![2],
    );
    expect(checkHttpMonitor).toHaveBeenCalledTimes(3);
  });

  it('records measured checks but not retries of a saved result', async () => {
    const test = setup();
    const registry = createMetrics();
    const metrics = createCheckMetrics(registry);
    const job = test.makeJob(data);
    for (let i = 0; i < 2; i++) {
      await processCheck(
        job,
        test.db as unknown as PrismaClient,
        test.events,
        env,
        test.checks,
        metrics,
      );
    }
    const output = await registry.metrics();
    expect(output).toContain('veylance_checks_total{result="down"} 1');
    expect(output).toContain('veylance_check_duration_seconds_count 1');
    expect(output).toContain('veylance_check_duration_seconds_sum 0.006');
  });

  it.each([1, 2])(
    'cancels the confirmation when recheck %i succeeds',
    async (successfulAttempt) => {
      const test = setup();
      await test.run(test.makeJob(data));
      const first = test.makeJob(test.checks.add.mock.calls[0]![1]);
      const second = test.makeJob(test.checks.add.mock.calls[1]![1]);
      result(successfulAttempt === 1 ? 'up' : 'down');
      vi.advanceTimersByTime(10000);
      await test.run(first);
      result(successfulAttempt === 2 ? 'up' : 'down');
      vi.advanceTimersByTime(10000);
      await test.run(second);
      expect(test.events.add).not.toHaveBeenCalled();
      expect(test.results.size).toBe(successfulAttempt === 1 ? 2 : 3);
    },
  );

  it('confirms only after both rechecks even if they finish out of order', async () => {
    const test = setup();
    await test.run(test.makeJob(data));
    const first = test.makeJob(test.checks.add.mock.calls[0]![1]);
    const second = test.makeJob(test.checks.add.mock.calls[1]![1]);
    vi.advanceTimersByTime(20000);
    await test.run(second);
    expect(test.events.add).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await test.run(first);
    expect(test.events.add).toHaveBeenCalledTimes(1);
    expect(test.events.add.mock.calls[0]![1]).toMatchObject({ status: 'down' });
  });

  it('publishes a scheduled down immediately when already confirmed down', async () => {
    const test = setup('down');
    await test.run(test.makeJob(data));
    expect(test.checks.add).not.toHaveBeenCalled();
    expect(test.events.add.mock.calls[0]![1]).toMatchObject({ status: 'down' });
  });

  it('publishes recovery immediately without rechecks', async () => {
    const test = setup('down');
    result('up');
    await test.run(test.makeJob(data));
    expect(test.checks.add).not.toHaveBeenCalled();
    expect(test.events.add.mock.calls[0]![1]).toMatchObject({ status: 'up' });
  });

  it('retries scheduling without rerunning the HTTP check', async () => {
    const test = setup();
    const job = test.makeJob(data);
    test.checks.add.mockRejectedValueOnce(new Error('redis unavailable'));
    await expect(test.run(job)).rejects.toThrow('redis unavailable');
    await test.run(job);
    expect(checkHttpMonitor).toHaveBeenCalledTimes(1);
    expect(test.checks.add).toHaveBeenCalledTimes(3);
  });

  it('keeps distinct jobs started in the same millisecond idempotent', async () => {
    const test = setup();
    result('up');
    const first = test.makeJob(data);
    const second = test.makeJob(data);
    await test.run(first);
    await test.run(second);
    await test.run(second);
    expect(test.results.size).toBe(2);
    expect(checkHttpMonitor).toHaveBeenCalledTimes(2);
    expect(test.events.add.mock.calls[0]![2]).not.toEqual(
      test.events.add.mock.calls[1]![2],
    );
    expect(test.events.add.mock.calls[1]![2]).toEqual(
      test.events.add.mock.calls[2]![2],
    );
  });

  it('skips paused or deleted monitors and rejects invalid jobs', async () => {
    const test = setup();
    test.tx.monitorConfig.findUnique.mockResolvedValue({
      enabled: false,
      updatedAt: new Date(data.monitor.updatedAt),
    });
    await test.run(test.makeJob(data));
    expect(checkHttpMonitor).not.toHaveBeenCalled();
    test.tx.monitorConfig.findUnique.mockResolvedValue(null);
    test.tx.deletedMonitor.findUnique.mockResolvedValue({ monitorId: id });
    await test.run(test.makeJob(data));
    expect(checkHttpMonitor).not.toHaveBeenCalled();
    const invalid = test.makeJob({ ...data, correlationId: '' });
    await expect(test.run(invalid)).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('ignores a recheck paused while its HTTP request is in flight', async () => {
    const test = setup();
    await test.run(test.makeJob(data));
    const recheck = test.makeJob(test.checks.add.mock.calls[0]![1]);
    vi.advanceTimersByTime(10000);
    vi.mocked(checkHttpMonitor).mockImplementationOnce(() => {
      test.tx.monitorConfig.findUnique.mockResolvedValue({
        enabled: false,
        updatedAt: new Date(data.monitor.updatedAt),
      });
      return Promise.resolve({
        measurement: {
          statusCode: 500,
          keywordFound: true,
          timings: { dns: 1, tcp: 2, tls: null, ttfb: 3, total: 6 },
        },
        classification: { status: 'down', reason: 'status' },
      });
    });
    await test.run(recheck);
    expect(test.results.size).toBe(1);
    expect(test.events.add).not.toHaveBeenCalled();
  });

  it('rejects a stale revision even when two configuration updates share a timestamp', async () => {
    const test = setup();
    test.tx.monitorConfig.findUnique.mockResolvedValue({
      enabled: true,
      updatedAt: new Date(data.monitor.updatedAt),
      revision: '550e8400-e29b-41d4-a716-446655440001',
    });
    await test.run(test.makeJob({ ...data, monitorRevision: id }));
    expect(checkHttpMonitor).not.toHaveBeenCalled();
    expect(test.events.add).not.toHaveBeenCalled();
  });
});
