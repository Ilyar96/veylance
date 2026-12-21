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
  type CheckCompleted,
  type IncidentEvent,
} from '@veylance/contracts';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import { createQueueConnection, QUEUE_PREFIX } from '@veylance/observability';
import { Queue } from 'bullmq';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processIncident } from '../src/modules/incidents/process-incident.js';

const execute = promisify(execFile);
const ownerId = randomUUID();
const projectId = randomUUID();

describe('incident state machine with PostgreSQL and Redis', () => {
  let postgres: StartedPostgreSqlContainer;
  let redis: StartedTestContainer;
  let db: PrismaClient;
  let notifications: Queue<IncidentEvent>;
  let connection: ReturnType<typeof createQueueConnection>;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(
      'timescale/timescaledb:2.18.0-pg17',
    ).start();
    redis = await new GenericContainer('redis:7.4.7-alpine')
      .withExposedPorts(6379)
      .start();
    const databaseUrl = postgres.getConnectionUri();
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
    connection = createQueueConnection(
      `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
      false,
    );
    notifications = new Queue<IncidentEvent>(QUEUE_NAMES.NOTIFICATIONS, {
      connection,
      prefix: QUEUE_PREFIX,
    });
  });

  afterAll(async () => {
    await notifications?.close();
    connection?.disconnect();
    await db?.$disconnect();
    await redis?.stop();
    await postgres?.stop();
  });

  function check(
    monitorId: string,
    second: number,
    status: 'up' | 'down',
  ): CheckCompleted {
    return {
      type: 'check.completed',
      monitorId,
      projectId,
      ownerId,
      monitorName: 'Site',
      monitorUrl: 'https://example.com',
      checkedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString(),
      status,
      reason: status === 'down' ? 'status' : null,
      statusCode: status === 'down' ? 500 : 200,
      duration: 10,
      correlationId: 'incident-test',
    };
  }

  it('creates and resolves separate incidents during flapping', async () => {
    const monitorId = randomUUID();
    for (const [second, status] of [
      [0, 'down'],
      [1, 'down'],
      [3, 'up'],
      [4, 'down'],
      [9, 'up'],
    ] as const) {
      await processIncident(
        check(monitorId, second, status),
        db,
        notifications,
      );
    }
    const incidents = await db.incident.findMany({
      where: { monitorId },
      orderBy: { startedAt: 'asc' },
    });
    expect(incidents).toHaveLength(2);
    expect(
      incidents.map(
        (incident) =>
          incident.resolvedAt!.getTime() - incident.startedAt.getTime(),
      ),
    ).toEqual([3000, 5000]);
    for (const incident of incidents) {
      expect(
        await db.incidentEvent.count({ where: { incidentId: incident.id } }),
      ).toBe(2);
    }
  });

  it('deduplicates a redelivered check and its notification', async () => {
    const monitorId = randomUUID();
    const event = check(monitorId, 0, 'down');
    await processIncident(event, db, notifications);
    await processIncident(event, db, notifications);
    const incident = await db.incident.findFirstOrThrow({
      where: { monitorId },
    });
    expect(await db.incident.count({ where: { monitorId } })).toBe(1);
    expect(
      await db.incidentEvent.count({ where: { incidentId: incident.id } }),
    ).toBe(1);
    expect(
      (await notifications.getJobs(['waiting'])).filter(
        (job) => job.data.incidentId === incident.id,
      ),
    ).toHaveLength(1);
  });

  it('serializes competing down events without errors', async () => {
    const monitorId = randomUUID();
    await Promise.all([
      processIncident(check(monitorId, 0, 'down'), db, notifications),
      processIncident(check(monitorId, 1, 'down'), db, notifications),
    ]);
    expect(
      await db.incident.count({ where: { monitorId, resolvedAt: null } }),
    ).toBe(1);
    expect(await db.incident.count({ where: { monitorId } })).toBe(1);
  });

  it('ignores a stale event after a newer one', async () => {
    const monitorId = randomUUID();
    await processIncident(check(monitorId, 2, 'down'), db, notifications);
    await processIncident(check(monitorId, 1, 'up'), db, notifications);
    const incident = await db.incident.findFirstOrThrow({
      where: { monitorId },
    });
    expect(incident.resolvedAt).toBeNull();
    expect(
      await db.incidentEvent.count({ where: { incidentId: incident.id } }),
    ).toBe(1);
  });

  it('republishes once after a failure between commit and publication', async () => {
    const monitorId = randomUUID();
    const event = check(monitorId, 0, 'down');
    await expect(
      processIncident(event, db, {
        add: () => Promise.reject(new Error('Redis unavailable')),
      }),
    ).rejects.toThrow('Redis unavailable');
    const incident = await db.incident.findFirstOrThrow({
      where: { monitorId },
    });
    expect(
      await db.incidentEvent.count({ where: { incidentId: incident.id } }),
    ).toBe(1);
    await processIncident(event, db, notifications);
    await processIncident(event, db, notifications);
    expect(
      (await notifications.getJobs(['waiting'])).filter(
        (job) => job.data.incidentId === incident.id,
      ),
    ).toHaveLength(1);
  });
});
