import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@veylance/db';
import { describe, expect, it, vi } from 'vitest';
import { MonitoringReadService } from './monitoring-read.service.js';

const monitorId = 'c5879c2a-5199-4605-a011-0d7b224706ef';
const checkedAt = new Date('2026-01-01T00:00:00.000Z');

describe('MonitoringReadService', () => {
  it('distinguishes an empty owned resource from a missing resource', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ monitorId: null, checkedAt: null }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ monitorId: null, checkedAt: null }]);
    const service = new MonitoringReadService({
      $queryRaw: query,
    } as unknown as PrismaClient);
    await expect(service.statuses('owner', 'project')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.statuses('owner', 'project')).resolves.toEqual([]);
    await expect(
      service.history('owner', monitorId, { limit: 1 }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.history('owner', monitorId, { limit: 1 }),
    ).resolves.toEqual({ items: [], nextCursor: null });
  });

  it('uses the confirmed result and binds history cursors to their monitor', async () => {
    const row = {
      monitorId,
      resultMonitorId: monitorId,
      checkedAt,
      status: 'down',
      reason: 'timeout',
      duration: 10,
    };
    const historyRow = {
      ...row,
      statusCode: null,
      dnsMs: 1,
      tcpMs: null,
      tlsMs: null,
      ttfbMs: null,
      totalMs: 10,
      error: 'timeout',
      isRecheck: false,
    };
    const query = vi
      .fn()
      .mockResolvedValueOnce([row])
      .mockResolvedValueOnce([
        historyRow,
        { ...historyRow, checkedAt: new Date(checkedAt.getTime() - 1) },
      ]);
    const service = new MonitoringReadService({
      $queryRaw: query,
    } as unknown as PrismaClient);
    await expect(service.statuses('owner', 'project')).resolves.toEqual([
      {
        monitorId,
        status: 'down',
        reason: 'timeout',
        duration: 10,
        checkedAt: checkedAt.toISOString(),
      },
    ]);
    const page = await service.history('owner', monitorId, { limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.checkedAt).toBe(checkedAt.toISOString());
    expect(page.nextCursor).not.toBeNull();
    await expect(
      service.history('owner', '1d2f3a4b-1234-4234-8234-123456789abc', {
        limit: 1,
        cursor: page.nextCursor!,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('returns certificate details only for an owned project', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          monitorId,
          origin: 'https://example.com',
          checkedAt,
          validTo: new Date(Date.now() + 14 * 86_400_000),
          issuer: { CN: 'Issuer' },
          trustError: 'EXPIRED',
          lastError: null,
        },
      ]);
    const service = new MonitoringReadService({
      $queryRaw: query,
    } as unknown as PrismaClient);
    await expect(service.certificates('other', 'project')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      service.certificates('owner', 'project'),
    ).resolves.toMatchObject([
      {
        monitorId,
        issuer: { CN: 'Issuer' },
        daysRemaining: 14,
        trustError: 'EXPIRED',
      },
    ]);
  });
});
