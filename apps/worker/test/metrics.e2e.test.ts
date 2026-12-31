import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Module, type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import {
  QUEUE_NAMES,
  TEST_JOB,
  type CheckJob,
  type TestJob,
} from '@veylance/contracts';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import {
  createCheckMetrics,
  createEmailCounter,
  createJobFailureCounter,
  createJobCompletionCounter,
  createLogger,
  createMetrics,
  createNotificationCounter,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { ChecksModule } from '../src/modules/checks/checks.module.js';
import { NotificationsModule } from '../src/modules/notifications/notifications.module.js';
import {
  OperationsModule,
  OperationsService,
  SERVICE,
} from '../src/modules/operations/operations.module.js';

const execute = promisify(execFile);

function metric(body: string, name: string, labels: string[] = []): number {
  const lines = body
    .split('\n')
    .filter(
      (line) =>
        line.startsWith(`${name}{`) &&
        labels.every((label) => line.includes(label)),
    );
  if (lines.length !== 1)
    throw new Error(`Expected one ${name} series, got ${lines.length}`);
  const value = Number(lines[0]!.split(' ').at(-1));
  if (!Number.isFinite(value)) throw new Error(`Invalid ${name} value`);
  return value;
}

describe('worker metrics with PostgreSQL and Redis', () => {
  let postgres: StartedPostgreSqlContainer | undefined;
  let redis: StartedTestContainer | undefined;
  let mailpit: StartedTestContainer | undefined;
  let db: PrismaClient | undefined;
  let target: Server | undefined;
  let targetPort: number;
  let redisUrl: string;
  const workers: INestApplicationContext[] = [];
  const urls: string[] = [];
  const connections: ReturnType<typeof createQueueConnection>[] = [];
  const queues: Array<Queue> = [];
  const eventListeners: QueueEvents[] = [];
  let fixtureWorker: Worker | undefined;
  let releaseActive: (() => void) | undefined;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(
      'timescale/timescaledb:2.18.0-pg17',
    ).start();
    redis = await new GenericContainer('redis:7.4.7-alpine')
      .withExposedPorts(6379)
      .start();
    mailpit = await new GenericContainer('axllent/mailpit:v1.27.4')
      .withExposedPorts(1025, 8025)
      .start();
    const databaseUrl = postgres.getConnectionUri();
    redisUrl = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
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
    target = createServer((_request, response) => response.end('ok'));
    target.listen(0, '127.0.0.1');
    await once(target, 'listening');
    const targetAddress = target.address();
    if (!targetAddress || typeof targetAddress === 'string')
      throw new Error('Missing target port');
    targetPort = targetAddress.port;
    const env = parseEnv({
      DATABASE_URL: databaseUrl,
      REDIS_URL: redisUrl,
      NODE_ENV: 'test',
      SSRF_ALLOWED_HOSTS: '127.0.0.1',
      SMTP_HOST: mailpit.getHost(),
      SMTP_PORT: String(mailpit.getMappedPort(1025)),
    });
    for (let i = 0; i < 2; i++) {
      const registry = createMetrics('worker');
      const failures = createJobFailureCounter(registry);
      const completions = createJobCompletionCounter(registry);
      const logger = createLogger('silent');
      @Module({
        imports: [
          OperationsModule.configure(env, logger, registry),
          ChecksModule.configure(
            env,
            logger,
            createCheckMetrics(registry),
            failures,
            completions,
          ),
          NotificationsModule.configure(
            env,
            logger,
            createEmailCounter(registry),
            createNotificationCounter(registry),
            failures,
            completions,
          ),
        ],
      })
      class TestWorkerModule {}
      const app = await NestFactory.createApplicationContext(TestWorkerModule, {
        logger: false,
      });
      workers.push(app);
      const port = await app.get<OperationsService>(SERVICE).listen(0);
      urls.push(`http://127.0.0.1:${port}/metrics`);
    }
  });

  afterAll(async () => {
    releaseActive?.();
    await fixtureWorker?.close();
    await Promise.all(eventListeners.map((events) => events.close()));
    await Promise.all(queues.map((queue) => queue.close()));
    connections.forEach((connection) => connection.disconnect());
    await Promise.all(workers.map((app) => app.close()));
    await db?.$disconnect();
    if (target)
      await new Promise<void>((resolve, reject) =>
        target!.close((error) => (error ? reject(error) : resolve())),
      );
    await mailpit?.stop();
    await redis?.stop();
    await postgres?.stop();
  });

  it('exports real checks, scheduler lag, deliveries, failures and common queue depths', async () => {
    if (!db || !mailpit) throw new Error('Missing test infrastructure');
    const connection = createQueueConnection(redisUrl, false);
    const eventConnection = createQueueConnection(redisUrl, true);
    const fixtureConnection = createQueueConnection(redisUrl, true);
    connections.push(connection, eventConnection, fixtureConnection);
    const checks = new Queue<CheckJob>(QUEUE_NAMES.CHECKS, {
      connection,
      prefix: QUEUE_PREFIX,
    });
    const notifications = new Queue<TestJob | Record<string, never>>(
      QUEUE_NAMES.NOTIFICATIONS,
      { connection, prefix: QUEUE_PREFIX },
    );
    const fixtureQueue = new Queue(QUEUE_NAMES.SSL_CHECKS, {
      connection,
      prefix: QUEUE_PREFIX,
    });
    queues.push(checks, notifications, fixtureQueue);
    const notificationEvents = new QueueEvents(QUEUE_NAMES.NOTIFICATIONS, {
      connection: eventConnection,
      prefix: QUEUE_PREFIX,
    });
    const fixtureEvents = new QueueEvents(QUEUE_NAMES.SSL_CHECKS, {
      connection: eventConnection,
      prefix: QUEUE_PREFIX,
    });
    eventListeners.push(notificationEvents, fixtureEvents);
    await Promise.all([
      notificationEvents.waitUntilReady(),
      fixtureEvents.waitUntilReady(),
    ]);

    const ownerId = randomUUID();
    const projectId = randomUUID();
    const monitorId = randomUUID();
    await db.project.create({
      data: { id: projectId, ownerId, name: 'Metrics' },
    });
    const channel = await db.notificationChannel.create({
      data: {
        projectId,
        ownerId,
        type: 'email',
        settings: { email: 'metrics@example.com' },
      },
    });
    const data: CheckJob = {
      monitor: {
        id: monitorId,
        projectId,
        name: 'Metrics',
        url: `http://127.0.0.1:${targetPort}/`,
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
      projectId,
      ownerId,
      correlationId: 'metrics-test',
      isRecheck: false,
    };
    await checks.upsertJobScheduler(
      monitorId,
      { every: 60_000 },
      { name: 'check', data },
    );
    const delivery = await notifications.add(TEST_JOB, {
      channelId: channel.id,
      ownerId,
      testId: randomUUID(),
      correlationId: 'metrics-test',
    });
    await delivery.waitUntilFinished(notificationEvents, 15_000);
    const invalid = await notifications.add(TEST_JOB, {}, { attempts: 1 });
    await expect(
      invalid.waitUntilFinished(notificationEvents, 15_000),
    ).rejects.toThrow();

    let activeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      activeStarted = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseActive = resolve;
    });
    fixtureWorker = new Worker(
      QUEUE_NAMES.SSL_CHECKS,
      async (job) => {
        if (job.name === 'fail') throw new Error('Fixture failure');
        activeStarted();
        await released;
      },
      { connection: fixtureConnection, prefix: QUEUE_PREFIX },
    );
    const failed = await fixtureQueue.add('fail', {}, { attempts: 1 });
    await expect(
      failed.waitUntilFinished(fixtureEvents, 15_000),
    ).rejects.toThrow();
    await fixtureQueue.add('active', {});
    await started;
    await fixtureQueue.add('waiting', {});
    await fixtureQueue.add('delayed', {}, { delay: 60_000 });

    await vi.waitFor(
      async () => {
        const bodies = await Promise.all(
          urls.map(async (url) => {
            const response = await fetch(url);
            expect(response.status).toBe(200);
            return response.text();
          }),
        );
        const sum = (name: string, labels: string[] = []) =>
          bodies.reduce((total, body) => {
            const exists = body
              .split('\n')
              .some(
                (line) =>
                  line.startsWith(`${name}{`) &&
                  labels.every((label) => line.includes(label)),
              );
            return total + (exists ? metric(body, name, labels) : 0);
          }, 0);
        expect(sum('veylance_checks_total', ['result="up"'])).toBeGreaterThan(
          0,
        );
        expect(sum('veylance_check_duration_seconds_count')).toBeGreaterThan(0);
        expect(
          sum('veylance_check_schedule_lag_seconds_count'),
        ).toBeGreaterThan(0);
        expect(
          sum('veylance_notification_attempts_total', [
            'channel="email"',
            'outcome="sent"',
          ]),
        ).toBe(1);
        expect(
          sum('veylance_job_failures_total', ['queue="notifications"']),
        ).toBeGreaterThan(0);
        expect(
          sum('veylance_job_completions_total', ['queue="notifications"']),
        ).toBe(1);
        expect(
          sum('veylance_job_completions_total', ['queue="checks"']),
        ).toBeGreaterThan(0);
        for (const body of bodies) {
          for (const state of ['wait', 'active', 'delayed', 'failed']) {
            expect(
              metric(body, 'veylance_queue_jobs', [
                'queue="ssl-checks"',
                `state="${state}"`,
              ]),
            ).toBe(1);
          }
          for (const queue of Object.values(QUEUE_NAMES)) {
            expect(body).toContain(`queue="${queue}"`);
          }
          expect(body).not.toContain(monitorId);
        }
        const counts = bodies.map((body) =>
          metric(body, 'veylance_queue_jobs', [
            'queue="ssl-checks"',
            'state="wait"',
          ]),
        );
        expect(Math.max(...counts)).toBe(1);
      },
      { timeout: 15_000, interval: 200 },
    );
  });
});
