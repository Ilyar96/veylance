import 'reflect-metadata';
import { HttpException, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@veylance/db';
import { describe, expect, it, vi } from 'vitest';
import { MonitorsService } from './monitors.service.js';

const row = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  projectId: '550e8400-e29b-41d4-a716-446655440001',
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
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

describe('MonitorsService', () => {
  it('does not publish when the transaction fails to commit', async () => {
    const events = { publish: vi.fn() };
    const db = {
      $transaction: vi.fn().mockRejectedValue(new Error('commit failed')),
    };
    const service = new MonitorsService(
      db as unknown as PrismaClient,
      1,
      events,
    );
    await expect(
      service.create('owner', row.projectId, {
        name: row.name,
        url: row.url,
        method: 'GET',
        intervalSeconds: 30,
        timeoutSeconds: 10,
        expectedStatusCodes: [200],
        headers: {},
        body: null,
        keyword: null,
      }),
    ).rejects.toThrow('commit failed');
    expect(events.publish).not.toHaveBeenCalled();
  });

  it('rejects creation at the owner limit within a locked transaction', async () => {
    const events = { publish: vi.fn() };
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(0),
      project: { findFirst: vi.fn().mockResolvedValue({ id: row.projectId }) },
      monitor: { count: vi.fn().mockResolvedValue(1), create: vi.fn() },
    };
    const db = {
      $transaction: vi.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const service = new MonitorsService(
      db as unknown as PrismaClient,
      1,
      events,
    );
    await expect(
      service.create('owner', row.projectId, {
        name: row.name,
        url: row.url,
        method: 'GET',
        intervalSeconds: 30,
        timeoutSeconds: 10,
        expectedStatusCodes: [200],
        headers: {},
        body: null,
        keyword: null,
      }),
    ).rejects.toThrow(HttpException);
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(tx.monitor.count).toHaveBeenCalledWith({
      where: { project: { ownerId: 'owner' } },
    });
    expect(tx.monitor.create).not.toHaveBeenCalled();
    expect(events.publish).not.toHaveBeenCalled();
  });

  it('sets pause/resume only when needed and does not expose another owner', async () => {
    const events = { publish: vi.fn() };
    const monitor = {
      updateManyAndReturn: vi
        .fn()
        .mockResolvedValueOnce([{ ...row, enabled: false }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([row])
        .mockResolvedValueOnce([]),
      findFirst: vi
        .fn()
        .mockResolvedValueOnce({ ...row, enabled: false })
        .mockResolvedValueOnce(null),
    };
    const service = new MonitorsService(
      { monitor } as unknown as PrismaClient,
      2,
      events,
    );
    expect((await service.setEnabled('owner', row.id, false)).enabled).toBe(
      false,
    );
    expect((await service.setEnabled('owner', row.id, false)).enabled).toBe(
      false,
    );
    expect((await service.setEnabled('owner', row.id, true)).enabled).toBe(
      true,
    );
    await expect(service.setEnabled('other', row.id, true)).rejects.toThrow(
      NotFoundException,
    );
    expect(monitor.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: row.id, project: { ownerId: 'owner' }, enabled: true },
      data: { enabled: false },
    });
    expect(events.publish).toHaveBeenCalledTimes(2);
  });
});
