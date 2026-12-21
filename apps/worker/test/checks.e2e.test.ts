import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import {
  type CheckCompleted,
  type CheckJob,
  type IncidentEvent,
  QUEUE_NAMES,
} from '@veylance/contracts';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import { createQueueConnection, QUEUE_PREFIX } from '@veylance/observability';
import { Queue, QueueEvents, Worker } from 'bullmq';
import {
  GenericContainer,
  Network,
  Wait,
  type StartedNetwork,
  type StartedTestContainer,
} from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { processCheck } from '../src/modules/checks/process-check.js';
import { processIncident } from '../src/modules/incidents/process-incident.js';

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
  let network: StartedNetwork;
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
    network = await new Network().start();
    postgres = await new PostgreSqlContainer(
      'timescale/timescaledb:2.18.0-pg17',
    )
      .withNetwork(network)
      .withNetworkAliases('postgres')
      .start();
    redis = await new GenericContainer('redis:7.4.7-alpine')
      .withNetwork(network)
      .withNetworkAliases('redis')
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
      (job) => processCheck(job, dbWithFault, events, env, queue),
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
    await network?.stop();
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
      ).toBe(status === 'up' ? 'up' : undefined);
    }
    expect(await events.getWaitingCount()).toBe(1);
    const published = await events.getWaiting();
    expect(published.map((job) => job.data.status)).toEqual(['up']);
  });

  it('retries a database failure without duplicating results', async () => {
    const monitorId = '550e8400-e29b-41d4-a716-446655440003';
    failTransaction = true;
    const job = await queue.add('check', data(monitorId, '/ok'), options);
    await job.waitUntilFinished(queueEvents, 10000);
    expect((await queue.getJob(job.id!))!.attemptsMade).toBe(2);
    expect(await db.checkResult.count({ where: { monitorId } })).toBe(1);
  });

  it('suppresses an isolated failure followed by a successful recheck', async () => {
    const monitorId = '550e8400-e29b-41d4-a716-446655440004';
    const job = await queue.add(
      'check',
      data(monitorId, '/flaky?pattern=FSS'),
      options,
    );
    await job.waitUntilFinished(queueEvents, 10000);
    await vi.waitFor(
      async () => {
        expect(await db.checkResult.count({ where: { monitorId } })).toBe(2);
        expect(
          await db.checkConfirmation.findUnique({ where: { monitorId } }),
        ).toBeNull();
      },
      { timeout: 18000, interval: 200 },
    );
    expect(
      (await events.getWaiting()).filter(
        (event) => event.data.monitorId === monitorId,
      ),
    ).toHaveLength(0);
    expect(
      await db.monitorState.findUnique({ where: { monitorId } }),
    ).toBeNull();
  }, 25000);

  it('publishes exactly one down event after three failures', async () => {
    const monitorId = '550e8400-e29b-41d4-a716-446655440005';
    const job = await queue.add(
      'check',
      data(monitorId, '/flaky?pattern=FFF'),
      options,
    );
    await job.waitUntilFinished(queueEvents, 10000);
    await vi.waitFor(
      async () => {
        expect(
          (await events.getWaiting()).filter(
            (event) => event.data.monitorId === monitorId,
          ),
        ).toHaveLength(1);
      },
      { timeout: 28000, interval: 200 },
    );
    expect(await db.checkResult.count({ where: { monitorId } })).toBe(3);
    expect(
      (await db.monitorState.findUnique({ where: { monitorId } }))?.status,
    ).toBe('down');
  }, 35000);

  it('opens and resolves an incident after confirmed mock-target failure', async () => {
    const monitorId = '550e8400-e29b-41d4-a716-446655440008';
    const notificationConnection = createQueueConnection(
      `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
      false,
    );
    const eventWorkerConnection = createQueueConnection(
      `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
      true,
    );
    const notifications = new Queue<IncidentEvent>(QUEUE_NAMES.NOTIFICATIONS, {
      connection: notificationConnection,
      prefix: QUEUE_PREFIX,
    });
    const eventWorker = new Worker<CheckCompleted>(
      QUEUE_NAMES.EVENTS,
      (job) => processIncident(job.data, db, notifications),
      { connection: eventWorkerConnection, prefix: QUEUE_PREFIX },
    );
    try {
      await fetch(`http://127.0.0.1:${port}/control?mode=fail`, {
        method: 'POST',
      });
      const down = await queue.add('check', data(monitorId, '/ok'), options);
      await down.waitUntilFinished(queueEvents, 10000);
      await vi.waitFor(
        async () => {
          expect(
            await db.incident.count({ where: { monitorId, resolvedAt: null } }),
          ).toBe(1);
        },
        { timeout: 30000, interval: 200 },
      );
      const incident = await db.incident.findFirstOrThrow({
        where: { monitorId },
      });
      await fetch(`http://127.0.0.1:${port}/control?mode=normal`, {
        method: 'POST',
      });
      const up = await queue.add('check', data(monitorId, '/ok'), options);
      await up.waitUntilFinished(queueEvents, 10000);
      await vi.waitFor(
        async () => {
          const closed = await db.incident.findUniqueOrThrow({
            where: { id: incident.id },
          });
          expect(closed.resolvedAt).not.toBeNull();
          expect(
            (await notifications.getWaiting()).filter(
              (message) => message.data.incidentId === incident.id,
            ),
          ).toHaveLength(2);
        },
        { timeout: 10000, interval: 200 },
      );
      const messages = (await notifications.getWaiting()).filter(
        (message) => message.data.incidentId === incident.id,
      );
      expect(messages.map((message) => message.name)).toEqual([
        'incident.opened',
        'incident.resolved',
      ]);
      const closed = await db.incident.findUniqueOrThrow({
        where: { id: incident.id },
      });
      expect(messages[1]!.data.duration).toBe(
        closed.resolvedAt!.getTime() - closed.startedAt.getTime(),
      );
      expect(
        await db.incidentEvent.count({ where: { incidentId: incident.id } }),
      ).toBe(2);
      const completed = await db.incidentCheck.findMany({
        where: { monitorId },
        orderBy: { checkedAt: 'asc' },
      });
      const published = await events.getCompleted();
      const original = published.find(
        (job) => job.data.monitorId === monitorId && job.data.status === 'down',
      );
      expect(original).toBeDefined();
      await processIncident(original!.data, db, notifications);
      expect(
        (await notifications.getWaiting()).filter(
          (message) => message.data.incidentId === incident.id,
        ),
      ).toHaveLength(2);
      expect(await db.incidentCheck.count({ where: { monitorId } })).toBe(
        completed.length,
      );
    } finally {
      await fetch(`http://127.0.0.1:${port}/control?mode=normal`, {
        method: 'POST',
      });
      await eventWorker.close();
      await notifications.close();
      notificationConnection.disconnect();
      eventWorkerConnection.disconnect();
    }
  }, 50000);

  it('republishes after a delivery failure and ignores older checks', async () => {
    const monitorId = '550e8400-e29b-41d4-a716-446655440009';
    const down: CheckCompleted = {
      type: 'check.completed',
      monitorId,
      projectId: id,
      ownerId: id,
      monitorName: 'Site',
      monitorUrl: 'https://example.com',
      checkedAt: '2026-01-01T00:00:02.000Z',
      status: 'down',
      reason: 'status',
      statusCode: 500,
      duration: 10,
      correlationId: 'test',
    };
    const add = vi
      .fn()
      .mockRejectedValueOnce(new Error('Redis unavailable'))
      .mockResolvedValue(undefined);
    await expect(processIncident(down, db, { add })).rejects.toThrow(
      'Redis unavailable',
    );
    expect(await db.incident.count({ where: { monitorId } })).toBe(1);
    await processIncident(down, db, { add });
    expect(add).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[0]).toEqual(add.mock.calls[1]);
    await processIncident(
      {
        ...down,
        checkedAt: '2026-01-01T00:00:01.000Z',
        status: 'up',
        reason: null,
        statusCode: 200,
      },
      db,
      { add },
    );
    expect(
      await db.incident.count({ where: { monitorId, resolvedAt: null } }),
    ).toBe(1);
    expect(add).toHaveBeenCalledTimes(2);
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

  it('finishes an active slow check before a container stops and does not repeat it after restart', async () => {
    await worker.close();
    const databaseUrl = new URL(postgres.getConnectionUri());
    databaseUrl.hostname = 'postgres';
    databaseUrl.port = '5432';
    const mock = await new GenericContainer('node:24-bookworm-slim')
      .withNetwork(network)
      .withNetworkAliases('mock-target')
      .withCopyFilesToContainer([
        {
          source: fileURLToPath(
            new URL('../../mock-target/src/server.ts', import.meta.url),
          ),
          target: '/server.ts',
        },
      ])
      .withCommand([
        'node',
        '--input-type=module',
        '-e',
        'import { createMockTargetServer } from "/server.ts"; const server = createMockTargetServer(); server.on("request", r => console.log("request:" + r.url)); server.listen(3002, "0.0.0.0", () => console.log("mock-ready"));',
      ])
      .withWaitStrategy(Wait.forLogMessage('mock-ready'))
      .start();
    const token = randomUUID();
    const image = `veylance-worker-e2e-${token}`;
    const project = `veylance-e2e-${token}`;
    const directory = await mkdtemp(join(tmpdir(), 'veylance-worker-e2e-'));
    const composeFile = join(directory, 'compose.yml');
    let built = false;
    const composeEnv = {
      ...process.env,
      WORKER_IMAGE: image,
      DATABASE_URL: databaseUrl.toString(),
      REDIS_URL: 'redis://redis:6379',
      TEST_NETWORK: network.getName(),
    };
    const compose = (...args: string[]) =>
      execute(
        'docker',
        [
          'compose',
          '--project-directory',
          directory,
          '-p',
          project,
          '-f',
          composeFile,
          ...args,
        ],
        { env: composeEnv },
      );
    try {
      await writeFile(
        composeFile,
        [
          'services:',
          '  worker:',
          '    image: ${WORKER_IMAGE}',
          '    stop_grace_period: 330s',
          '    environment:',
          '      DATABASE_URL: ${DATABASE_URL}',
          '      REDIS_URL: ${REDIS_URL}',
          '      NODE_ENV: test',
          '      SSRF_ALLOWED_HOSTS: mock-target',
          '      CHECK_DEGRADED_THRESHOLD_MS: "10000"',
          '    networks: [test]',
          'networks:',
          '  test:',
          '    external: true',
          '    name: ${TEST_NETWORK}',
          '',
        ].join('\n'),
      );
      await execute(
        'docker',
        ['build', '-t', image, '-f', 'apps\\worker\\Dockerfile', '.'],
        {
          cwd: fileURLToPath(new URL('../../../', import.meta.url)),
          maxBuffer: 8 * 1024 * 1024,
        },
      );
      built = true;
      await compose('up', '-d', '--wait', 'worker');
      const monitorId = '550e8400-e29b-41d4-a716-446655440006';
      const check = data(monitorId, '/slow?ms=5000');
      check.monitor.url = 'http://mock-target:3002/slow?ms=5000';
      check.monitor.timeoutSeconds = 10;
      const job = await queue.add('check', check, options);
      await vi.waitFor(
        async () => {
          const logs = await execute('docker', ['logs', mock.getId()]);
          expect(logs.stdout).toContain('request:/slow?ms=5000');
        },
        { timeout: 10000, interval: 200 },
      );
      await compose('stop', 'worker');
      expect(
        await db.checkResult.findMany({ where: { monitorId } }),
      ).toMatchObject([{ status: 'up', isRecheck: false }]);
      expect(await job.getState()).toBe('completed');
      await compose('start', 'worker');
      await new Promise((resolve) => setTimeout(resolve, 2000));
      expect(await db.checkResult.count({ where: { monitorId } })).toBe(1);
      expect((await queue.getJob(job.id!))?.attemptsMade).toBe(1);

      const interruptId = '550e8400-e29b-41d4-a716-446655440007';
      const interruptCheck = data(interruptId, '/slow?ms=5000&case=sigint');
      interruptCheck.monitor.url =
        'http://mock-target:3002/slow?ms=5000&case=sigint';
      interruptCheck.monitor.timeoutSeconds = 10;
      const interruptJob = await queue.add('check', interruptCheck, options);
      await vi.waitFor(
        async () => {
          const logs = await execute('docker', ['logs', mock.getId()]);
          expect(logs.stdout).toContain('request:/slow?ms=5000&case=sigint');
        },
        { timeout: 10000, interval: 200 },
      );
      await compose('kill', '-s', 'SIGINT', 'worker');
      await interruptJob.waitUntilFinished(queueEvents, 15000);
      expect(
        await db.checkResult.count({ where: { monitorId: interruptId } }),
      ).toBe(1);
      const { stdout: workerId } = await compose('ps', '--all', '-q', 'worker');
      await vi.waitFor(
        async () => {
          const state = await execute('docker', [
            'inspect',
            '--format',
            '{{.State.Running}}',
            workerId.trim(),
          ]);
          expect(state.stdout.trim()).toBe('false');
        },
        { timeout: 10000, interval: 200 },
      );
    } finally {
      try {
        if (built) await compose('down');
      } finally {
        try {
          await mock.stop({ timeout: 10000 });
        } finally {
          try {
            if (built) await execute('docker', ['image', 'rm', image]);
          } finally {
            await rm(composeFile, { force: true });
            await rmdir(directory);
          }
        }
      }
    }
  }, 300000);
});
