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
  DELIVERY_JOB,
  type DeliveryJob,
  type CheckCompleted,
  type IncidentEvent,
} from '@veylance/contracts';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import { createQueueConnection, QUEUE_PREFIX } from '@veylance/observability';
import { Queue } from 'bullmq';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { processNotification } from '../src/modules/notifications/process-notification.js';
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

  it('fans out only to active channels and deduplicates persisted sends after Redis removal', async () => {
    const project = await db.project.create({
      data: { name: 'Mail', ownerId },
    });
    const channels = await Promise.all(
      [true, true, false].map((enabled, i) =>
        db.notificationChannel.create({
          data: {
            projectId: project.id,
            ownerId,
            type: 'email',
            enabled,
            settings: { email: `site${i}@example.com` },
          },
        }),
      ),
    );
    const incidentId = randomUUID();
    const event: IncidentEvent = {
      monitorId: randomUUID(),
      monitorName: 'Site',
      monitorUrl: 'https://example.com',
      correlationId: 'mail',
      type: 'incident.opened',
      incidentId,
      projectId: project.id,
      ownerId,
      startedAt: new Date().toISOString(),
      resolvedAt: null,
      duration: null,
      reason: 'status',
    };
    const job = { name: event.type, data: event };
    const queue = new Queue<DeliveryJob>(QUEUE_NAMES.NOTIFICATIONS, {
      connection,
      prefix: QUEUE_PREFIX,
    });
    const send = vi.fn(async () => {});
    try {
      await processNotification(job, db, queue, send);
      const ids = channels.map(
        (channel) => `${incidentId}-${channel.id}-${event.type}`,
      );
      const [first, second, disabled] = await Promise.all(
        ids.map((id) => queue.getJob(id)),
      );
      expect(disabled).toBeUndefined();
      if (!first?.id || !second) throw new Error('Missing deliveries');
      expect(first.name).toBe(DELIVERY_JOB);
      await db.notificationChannel.update({
        where: { id: second.data.channelId },
        data: { enabled: false },
      });
      await processNotification(second, db, queue, send);
      expect(send).not.toHaveBeenCalled();
      send.mockRejectedValueOnce(new Error('SMTP unavailable'));
      await expect(processNotification(first, db, queue, send)).rejects.toThrow(
        'SMTP delivery failed',
      );
      await processNotification(first, db, queue, send);
      await first.remove();
      await processNotification(job, db, queue, send);
      const duplicate = await queue.getJob(first.id);
      if (!duplicate) throw new Error('Missing duplicate');
      await processNotification(duplicate, db, queue, send);
      expect(send).toHaveBeenCalledTimes(2);
      const deliveries = await db.notificationDelivery.findMany({
        where: { incidentId },
      });
      expect(deliveries).toMatchObject([
        {
          status: 'sent',
          attempts: 2,
          lastError: null,
        },
      ]);
      expect(deliveries[0]?.sentAt).toBeInstanceOf(Date);
      await second.remove();
      await duplicate.remove();
    } finally {
      await queue.close();
    }
  });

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
