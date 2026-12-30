import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import {
  QUEUE_NAMES,
  SSL_CHECK_JOB_NAME,
  type SslCheckJob,
  type SslExpiring,
} from '@veylance/contracts';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import { createQueueConnection, QUEUE_PREFIX } from '@veylance/observability';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { processSsl } from '../src/modules/ssl/process-ssl.js';
import { readCertificate } from '../src/modules/ssl/read-certificate.js';

vi.mock('../src/modules/ssl/read-certificate.js', () => ({
  readCertificate: vi.fn(),
}));

const execute = promisify(execFile);
const now = new Date('2026-01-01T00:00:00.000Z');
const day = 86_400_000;

describe('SSL expiry persistence', () => {
  let postgres: StartedPostgreSqlContainer;
  let db: PrismaClient;
  let databaseUrl: string;
  let redis: StartedTestContainer;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(
      'timescale/timescaledb:2.18.0-pg17',
    ).start();
    databaseUrl = postgres.getConnectionUri();
    await execute(
      process.execPath,
      [
        fileURLToPath(
          new URL(
            '../../../packages/db/node_modules/prisma/build/index.js',
            import.meta.url,
          ),
        ),
        'migrate',
        'deploy',
      ],
      {
        cwd: fileURLToPath(new URL('../../../packages/db/', import.meta.url)),
        env: { ...process.env, DATABASE_URL: databaseUrl },
      },
    );
    db = createPrismaClient({ connectionString: databaseUrl });
    redis = await new GenericContainer('redis:7.4.7-alpine')
      .withExposedPorts(6379)
      .start();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });
  afterAll(async () => {
    await db?.$disconnect();
    await redis?.stop();
    await postgres?.stop();
  });

  async function setup() {
    const id = randomUUID();
    const data: SslCheckJob = {
      monitor: {
        id,
        projectId: id,
        name: 'Site',
        url: 'https://example.com',
        method: 'GET',
        intervalSeconds: 30,
        timeoutSeconds: 3,
        expectedStatusCodes: [200],
        headers: {},
        body: null,
        keyword: null,
        enabled: true,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
      projectId: id,
      ownerId: id,
      correlationId: 'ssl-test',
      monitorRevision: id,
    };
    await db.monitorConfig.create({
      data: { monitorId: id, updatedAt: now, enabled: true, revision: id },
    });
    const env = parseEnv({
      DATABASE_URL: databaseUrl,
      REDIS_URL: 'redis://localhost',
      NODE_ENV: 'test',
    });
    const events = {
      add: vi
        .fn<
          (
            name: string,
            event: SslExpiring,
            options: { jobId: string },
          ) => Promise<unknown>
        >()
        .mockResolvedValue(undefined),
    };
    const record = vi.fn<(outcome: 'success' | 'error') => void>();
    return { data, events, env, record };
  }

  function certificate(fingerprint: string, expiresAt: Date) {
    vi.mocked(readCertificate).mockResolvedValue({
      certificate: {
        issuer: { CN: 'Issuer' },
        subject: { CN: 'example.com' },
        altNames: ['DNS:example.com'],
        validFrom: now.toISOString(),
        validTo: expiresAt.toISOString(),
        fingerprint,
        chain: [],
        trustError: null,
      },
    });
  }

  it('emits once at each threshold and starts over for a new fingerprint', async () => {
    const { data, events, env, record } = await setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    const expires = new Date(now.getTime() + 30 * day);
    certificate('A', expires);
    for (const days of [30, 30, 14, 14, 7, 7, 1, 1]) {
      vi.setSystemTime(expires.getTime() - days * day);
      await processSsl({ data }, db, events, env, record);
    }
    expect(events.add.mock.calls.map((call) => call[1].threshold)).toEqual([
      30, 14, 7, 1,
    ]);
    certificate('B', new Date(Date.now() + 7 * day));
    await processSsl({ data }, db, events, env, record);
    await processSsl({ data }, db, events, env, record);
    expect(events.add.mock.calls.map((call) => call[1].threshold)).toEqual([
      30, 14, 7, 1, 7,
    ]);
    expect(
      await db.sslCertificate.findUnique({
        where: { monitorId: data.monitor.id },
      }),
    ).toMatchObject({
      fingerprint: 'B',
      lastError: null,
    });
  });

  it('does not retain an old host certificate if the new host is unreachable', async () => {
    const { data, events, env, record } = await setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    certificate('E', new Date(now.getTime() + 50 * day));
    await processSsl({ data }, db, events, env, record);
    const updatedAt = new Date(now.getTime() + day);
    await db.monitorConfig.update({
      where: { monitorId: data.monitor.id },
      data: { updatedAt },
    });
    data.monitor.url = 'https://other.example.com';
    data.monitor.updatedAt = updatedAt.toISOString();
    vi.setSystemTime(updatedAt);
    vi.mocked(readCertificate).mockResolvedValue({ error: 'ECONNREFUSED' });
    await processSsl({ data }, db, events, env, record);
    expect(
      await db.sslCertificate.findUnique({
        where: { monitorId: data.monitor.id },
      }),
    ).toMatchObject({
      origin: 'https://other.example.com',
      fingerprint: null,
      validTo: null,
      lastError: 'ECONNREFUSED',
    });
  });

  it('emits only the nearest threshold when first seen five days before expiry and retries publishing', async () => {
    const { data, events, env, record } = await setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    certificate('C', new Date(now.getTime() + 5 * day));
    events.add.mockRejectedValueOnce(new Error('Redis unavailable'));
    await expect(processSsl({ data }, db, events, env, record)).rejects.toThrow(
      'Redis unavailable',
    );
    await processSsl({ data }, db, events, env, record);
    await processSsl({ data }, db, events, env, record);
    expect(events.add).toHaveBeenCalledTimes(2);
    expect(events.add.mock.calls.map((call) => call[1].threshold)).toEqual([
      7, 7,
    ]);
    expect(events.add.mock.calls[0]?.[2].jobId).toBe(
      events.add.mock.calls[1]?.[2].jobId,
    );
    expect(
      await db.sslExpiryEvent.count({ where: { monitorId: data.monitor.id } }),
    ).toBe(1);
  });

  it('deduplicates concurrent publication through the real Redis queue', async () => {
    const { data, env, record } = await setup();
    certificate('F', new Date(Date.now() + 5 * day));
    const connection = createQueueConnection(
      `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
      false,
    );
    const events = new Queue<SslExpiring>(QUEUE_NAMES.SSL_EVENTS, {
      connection,
      prefix: QUEUE_PREFIX,
    });

    try {
      await Promise.all([
        processSsl({ data }, db, events, env, record),
        processSsl({ data }, db, events, env, record),
      ]);
      const jobs = await events.getJobs(['waiting']);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.data.threshold).toBe(7);
      expect(
        await db.sslExpiryEvent.count({
          where: { monitorId: data.monitor.id },
        }),
      ).toBe(1);
    } finally {
      await events.close();
      connection.disconnect();
    }
  });

  it('runs a scheduled SSL job through BullMQ and persists its event', async () => {
    const { data, env, record } = await setup();
    certificate('123456', new Date(Date.now() + 5 * day));
    const url = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
    const producer = createQueueConnection(url, false);
    const consumer = createQueueConnection(url, true);
    const listener = createQueueConnection(url, true);
    const checks = new Queue<SslCheckJob>(QUEUE_NAMES.SSL_CHECKS, {
      connection: producer,
      prefix: QUEUE_PREFIX,
    });
    const events = new Queue<SslExpiring>(QUEUE_NAMES.SSL_EVENTS, {
      connection: producer,
      prefix: QUEUE_PREFIX,
    });
    const queueEvents = new QueueEvents(QUEUE_NAMES.SSL_CHECKS, {
      connection: listener,
      prefix: QUEUE_PREFIX,
    });
    const worker = new Worker<SslCheckJob>(
      QUEUE_NAMES.SSL_CHECKS,
      (job) => processSsl(job, db, events, env, record),
      { connection: consumer, prefix: QUEUE_PREFIX },
    );
    try {
      await queueEvents.waitUntilReady();
      const job = await checks.upsertJobScheduler(
        data.monitor.id,
        { every: day },
        { name: SSL_CHECK_JOB_NAME, data },
      );
      await job.waitUntilFinished(queueEvents, 15000);
      expect(
        await db.sslCertificate.findUnique({
          where: { monitorId: data.monitor.id },
        }),
      ).toMatchObject({
        fingerprint: '123456',
      });
      const event = await events.getJob(`${data.monitor.id}-123456-7`);
      expect(event?.data).toMatchObject({
        monitorId: data.monitor.id,
        threshold: 7,
      });
    } finally {
      await worker.close();
      await queueEvents.close();
      await checks.close();
      await events.close();
      producer.disconnect();
      consumer.disconnect();
      listener.disconnect();
    }
  });

  it('records an unreachable host without throwing and preserves the last certificate', async () => {
    const { data, events, env, record } = await setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    certificate('D', new Date(now.getTime() + 50 * day));
    await processSsl({ data }, db, events, env, record);
    vi.mocked(readCertificate).mockResolvedValue({ error: 'ECONNREFUSED' });
    vi.setSystemTime(now.getTime() + day);
    await expect(
      processSsl({ data }, db, events, env, record),
    ).resolves.toBeUndefined();
    expect(record.mock.calls.map((call) => call[0])).toEqual([
      'success',
      'error',
    ]);
    expect(
      await db.sslCertificate.findUnique({
        where: { monitorId: data.monitor.id },
      }),
    ).toMatchObject({
      fingerprint: 'D',
      lastError: 'ECONNREFUSED',
    });
  });
});
