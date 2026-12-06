import 'reflect-metadata';
import { Prisma, type PrismaClient } from '@veylance/db';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.module.js';
import type { PasswordService } from './password.service.js';

describe('AuthService', () => {
  it('removes credentials from unexpected database errors', async () => {
    const password = 'a secure password';
    const hash = '$argon2id$test-hash';
    const create = vi
      .fn()
      .mockRejectedValue(new Error(`failed ${password} ${hash}`));
    const db = { user: { create } } as unknown as PrismaClient;
    const passwords = {
      hash: vi.fn().mockResolvedValue(hash),
    } as unknown as PasswordService;
    const service = new AuthService(db, passwords);

    try {
      await service.register({ email: 'user@example.com', password });
      throw new Error('Expected failure');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).stack).not.toContain(password);
      expect((error as Error).stack).not.toContain(hash);
      expect((error as Error).message).toContain('[Redacted]');
    }
  });

  it('preserves uniqueness errors for the global filter', async () => {
    const error = new Prisma.PrismaClientKnownRequestError('duplicate', {
      code: 'P2002',
      clientVersion: '7',
    });
    const db = {
      user: { create: vi.fn().mockRejectedValue(error) },
    } as unknown as PrismaClient;
    const passwords = {
      hash: vi.fn().mockResolvedValue('hash'),
    } as unknown as PasswordService;
    await expect(
      new AuthService(db, passwords).register({
        email: 'user@example.com',
        password: 'a secure password',
      }),
    ).rejects.toBe(error);
  });
});
