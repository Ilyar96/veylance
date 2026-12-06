import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@veylance/db';
import { describe, expect, it, vi } from 'vitest';
import { ProjectsService } from './projects.service.js';

describe('ProjectsService', () => {
  it('constrains reads and writes by owner and returns 404 for absent projects', async () => {
    const project = {
      findFirst: vi.fn().mockResolvedValue(null),
      updateManyAndReturn: vi.fn().mockResolvedValue([]),
      findMany: vi.fn().mockResolvedValue([]),
    };
    const tx = { $queryRaw: vi.fn().mockResolvedValue([]) };
    const db = {
      project,
      $transaction: vi.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const events = { publish: vi.fn() };
    const service = new ProjectsService(db as unknown as PrismaClient, events);
    await expect(service.get('owner', 'id')).rejects.toThrow(NotFoundException);
    await expect(
      service.update('owner', 'id', { name: 'new' }),
    ).rejects.toThrow(NotFoundException);
    await expect(service.delete('owner', 'id')).rejects.toThrow(
      NotFoundException,
    );
    await service.list('owner', { limit: 20 });
    expect(project.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ownerId: 'owner', id: 'id' } }),
    );
    expect(project.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ownerId: 'owner', id: 'id' } }),
    );
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(events.publish).not.toHaveBeenCalled();
    expect(project.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ownerId: 'owner' }, take: 21 }),
    );
  });
});
