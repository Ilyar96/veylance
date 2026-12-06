import { describe, expect, it, vi } from 'vitest';
import { EVENT_NAMES, type MonitorEvent } from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { InProcessEventBus } from '../../common/event-publisher.js';
import { SchedulerService } from './scheduler.service.js';

const id = '550e8400-e29b-41d4-a716-446655440000';
const monitor = {
  id,
  projectId: id,
  name: 'Site',
  url: 'https://example.com',
  method: 'GET' as const,
  intervalSeconds: 30,
  timeoutSeconds: 10,
  expectedStatusCodes: [200],
  headers: {},
  body: null,
  keyword: null,
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const envelope = {
  eventId: id,
  version: 1 as const,
  occurredAt: monitor.createdAt,
  correlationId: 'request-id',
  monitorRevision: id,
};

describe('monitor scheduling', () => {
  it('creates, changes, pauses, resumes and removes schedulers on events', async () => {
    const queue = {
      upsertJobScheduler: vi.fn().mockResolvedValue(undefined),
      removeJobScheduler: vi.fn().mockResolvedValue(true),
    };
    const bus = new InProcessEventBus();
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      deletedMonitor: {
        upsert: vi.fn().mockResolvedValue({}),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      monitorState: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      checkConfirmation: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      monitorConfig: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const db = {
      $transaction: (fn: (value: typeof tx) => Promise<void>) => fn(tx),
    };
    const service = new SchedulerService(
      queue,
      bus,
      db as unknown as PrismaClient,
    );
    service.onModuleInit();
    const event: MonitorEvent = {
      ...envelope,
      type: EVENT_NAMES.MONITOR_CREATED,
      payload: { ownerId: id, monitor },
    };
    await bus.publish(event);
    await bus.publish(event);
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(2);
    expect(queue.upsertJobScheduler).toHaveBeenLastCalledWith(
      id,
      { every: 30000 },
      {
        name: 'check',
        data: {
          monitor,
          projectId: id,
          ownerId: id,
          correlationId: 'request-id',
          monitorRevision: id,
          isRecheck: false,
        },
        opts: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 100,
          removeOnFail: 100,
        },
      },
    );
    await bus.publish({
      ...event,
      type: EVENT_NAMES.MONITOR_UPDATED,
      payload: { ownerId: id, monitor: { ...monitor, intervalSeconds: 60 } },
    });
    expect(queue.upsertJobScheduler).toHaveBeenLastCalledWith(
      id,
      { every: 60000 },
      {
        name: 'check',
        data: {
          monitor: { ...monitor, intervalSeconds: 60 },
          projectId: id,
          ownerId: id,
          correlationId: 'request-id',
          monitorRevision: id,
          isRecheck: false,
        },
        opts: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 100,
          removeOnFail: 100,
        },
      },
    );
    await bus.publish({
      ...event,
      type: EVENT_NAMES.MONITOR_UPDATED,
      payload: { ownerId: id, monitor: { ...monitor, enabled: false } },
    });
    expect(queue.removeJobScheduler).toHaveBeenCalledWith(id);
    await bus.publish({ ...event, type: EVENT_NAMES.MONITOR_UPDATED });
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(4);
    await bus.publish({
      ...envelope,
      type: EVENT_NAMES.MONITOR_DELETED,
      payload: { ownerId: id, projectId: id, monitorId: id },
    });
    expect(queue.removeJobScheduler).toHaveBeenCalledTimes(2);
    expect(tx.monitorState.deleteMany).toHaveBeenCalledWith({
      where: { monitorId: id },
    });
    service.onModuleDestroy();
    await bus.publish(event);
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(4);
  });

  it('propagates queue errors to the publisher', async () => {
    const queue = {
      upsertJobScheduler: vi
        .fn()
        .mockRejectedValue(new Error('Redis unavailable')),
      removeJobScheduler: vi.fn().mockResolvedValue(true),
    };
    const bus = new InProcessEventBus();
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      deletedMonitor: { findUnique: vi.fn().mockResolvedValue(null) },
      monitorConfig: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
      checkConfirmation: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const db = {
      $transaction: (fn: (value: typeof tx) => Promise<boolean>) => fn(tx),
    };
    new SchedulerService(
      queue,
      bus,
      db as unknown as PrismaClient,
    ).onModuleInit();
    await expect(
      bus.publish({
        ...envelope,
        type: EVENT_NAMES.MONITOR_CREATED,
        payload: { ownerId: id, monitor },
      }),
    ).rejects.toThrow('Redis unavailable');
  });

  it('invalidates pending confirmations for a new revision even within the same millisecond', async () => {
    const newRevision = '550e8400-e29b-41d4-a716-446655440001';
    const queue = {
      upsertJobScheduler: vi.fn().mockResolvedValue(undefined),
      removeJobScheduler: vi.fn().mockResolvedValue(true),
    };
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      deletedMonitor: { findUnique: vi.fn().mockResolvedValue(null) },
      monitorConfig: {
        findUnique: vi.fn().mockResolvedValue({
          updatedAt: new Date(monitor.updatedAt),
          revision: id,
          enabled: true,
        }),
        upsert: vi.fn().mockResolvedValue({}),
      },
      checkConfirmation: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const db = {
      $transaction: (fn: (value: typeof tx) => Promise<boolean>) => fn(tx),
    };
    const service = new SchedulerService(
      queue,
      new InProcessEventBus(),
      db as unknown as PrismaClient,
    );
    await service.handle({
      ...envelope,
      eventId: newRevision,
      type: EVENT_NAMES.MONITOR_UPDATED,
      payload: { ownerId: id, monitor },
    });
    expect(tx.checkConfirmation.deleteMany).toHaveBeenCalledWith({
      where: { monitorId: id },
    });
    expect(tx.monitorConfig.upsert).toHaveBeenCalledWith({
      where: { monitorId: id },
      create: {
        monitorId: id,
        updatedAt: new Date(monitor.updatedAt),
        enabled: true,
        revision: newRevision,
      },
      update: {
        updatedAt: new Date(monitor.updatedAt),
        enabled: true,
        revision: newRevision,
      },
    });
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      id,
      { every: 30000 },
      {
        name: 'check',
        data: {
          monitor,
          projectId: id,
          ownerId: id,
          correlationId: 'request-id',
          monitorRevision: newRevision,
          isRecheck: false,
        },
        opts: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 100,
          removeOnFail: 100,
        },
      },
    );
  });
});
