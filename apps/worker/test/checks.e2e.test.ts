import { execFile } from 'node:child_process';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import {
  type CheckCompleted,
  type CheckJob,
  QUEUE_NAMES,
} from '@veylance/contracts';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import { createQueueConnection, QUEUE_PREFIX } from '@veylance/observability';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { processCheck } from '../src/modules/checks/process-check.js';

const execute = promisify(execFile);
const id = '550e8400-e29b-41d4-a716-446655440000';
const mockTargetPath = new URL(
  '../../mock-target/src/server.ts',
  import.meta.url,
).href;
const { createMockTargetServer } = (await import(mockTargetPath)) as {
  createMockTargetServer: () => Server;
};

describe('checks with PostgreSQL and Redis', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedTestContainer;
  let db: PrismaClient;
  let queue: Queue<CheckJob>;
  let events: Queue<CheckCompleted>;
  let queueEvents: QueueEvents;
  let worker: Worker<CheckJob>;
  let server: Server;
  let port: number;
  const connections: ReturnType<typeof createQueueConnection>[] = [];
  let failTransaction = false;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(
      'timescale/timescaledb:2.18.0-pg17',
    ).start();
    redis = await new GenericContainer('redis:7.4.7-alpine')
      .withExposedPorts(6379)
      .start();
    const databaseUrl = postgres.getConnectionUri();
    const redisUrl = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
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
    server = createMockTargetServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing port');
    port = address.port;
    const env = parseEnv({
      DATABASE_URL: databaseUrl,
      REDIS_URL: redisUrl,
      NODE_ENV: 'test',
      SSRF_ALLOWED_HOSTS: '127.0.0.1',
    });
    const connection = createQueueConnection(redisUrl, false);
    const eventConnection = createQueueConnection(redisUrl, true);
    const workerConnection = createQueueConnection(redisUrl, true);
    connections.push(connection, eventConnection, workerConnection);
    queue = new Queue<CheckJob>(QUEUE_NAMES.CHECKS, {
      connection,
      prefix: QUEUE_PREFIX,
    });
    events = new Queue<CheckCompleted>(QUEUE_NAMES.EVENTS, {
      connection,
      prefix: QUEUE_PREFIX,
    });
    queueEvents = new QueueEvents(QUEUE_NAMES.CHECKS, {
      connection: eventConnection,
      prefix: QUEUE_PREFIX,
    });
    const dbWithFault = new Proxy(db, {
      get(target, property, receiver) {
        if (property === '$transaction') {
          return (...args: Parameters<PrismaClient['$transaction']>) => {
            if (failTransaction) {
              failTransaction = false;
              return Promise.reject(new Error('Database unavailable'));
            }
            return target.$transaction(...args);
          };
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return value;
      },
    });
    worker = new Worker<CheckJob>(
      QUEUE_NAMES.CHECKS,
      (job) => processCheck(job, dbWithFault, events, env),
      {
        connection: workerConnection,
        prefix: QUEUE_PREFIX,
      },
    );
    await queueEvents.waitUntilReady();
  });

  afterAll(async () => {
    await worker?.close();
    await queueEvents?.close();
    await events?.close();
    await queue?.close();
    connections.forEach((connection) => connection.disconnect());
    await db?.$disconnect();
    if (server)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    await redis?.stop();
    await postgres?.stop();
  });

  function data(monitorId: string, path: string): CheckJob {
    return {
      monitor: {
        id: monitorId,
        projectId: id,
        name: 'Site',
        url: `http://127.0.0.1:${port}${path}`,
        method: 'GET',
        intervalSeconds: 30,
        timeoutSeconds: 3,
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
      correlationId: 'test',
      isRecheck: false,
    };
  }
  const options = { attempts: 3, backoff: { type: 'exponential', delay: 100 } };

  it('stores successful and failed site checks without retrying', async () => {
    for (const [monitorId, path, status, reason] of [
      ['550e8400-e29b-41d4-a716-446655440001', '/ok', 'up', null],
      ['550e8400-e29b-41d4-a716-446655440002', '/500', 'down', 'status'],
    ] as const) {
      const job = await queue.add('check', data(monitorId, path), options);
      await job.waitUntilFinished(queueEvents, 10000);
      expect(await job.getState()).toBe('completed');
      expect((await queue.getJob(job.id!))?.attemptsMade).toBe(1);
      const results = await db.checkResult.findMany({ where: { monitorId } });
      expect(results).toMatchObject([
        {
          status,
          reason,
          statusCode: path === '/ok' ? 200 : 500,
        },
      ]);
      expect(results[0]?.tcpMs).toBeTypeOf('number');
      expect(results[0]?.ttfbMs).toBeTypeOf('number');
      expect(
        (await db.monitorState.findUnique({ where: { monitorId } }))?.status,
      ).toBe(status);
    }
    expect(await events.getWaitingCount()).toBe(2);
    const published = await events.getWaiting();
    expect(published.map((job) => job.data.status).sort()).toEqual([
      'down',
      'up',
    ]);
  });

  it('retries a database failure without duplicating results', async () => {
    const monitorId = '550e8400-e29b-41d4-a716-446655440003';
    failTransaction = true;
    const job = await queue.add('check', data(monitorId, '/ok'), options);
    await job.waitUntilFinished(queueEvents, 10000);
    expect((await queue.getJob(job.id!))!.attemptsMade).toBe(2);
    expect(await db.checkResult.count({ where: { monitorId } })).toBe(1);
  });

  it('does not retry malformed data', async () => {
    const job = await queue.add(
      'check',
      { ...data(id, '/ok'), correlationId: '' },
      options,
    );
    await expect(job.waitUntilFinished(queueEvents, 10000)).rejects.toThrow(
      'Invalid check job data',
    );
    expect((await queue.getJob(job.id!))?.attemptsMade).toBe(1);
  });
});
