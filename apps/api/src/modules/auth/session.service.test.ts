import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@veylance/db';
import type { createLogger } from '@veylance/observability';
import { describe, expect, it, vi } from 'vitest';
import type { AccessTokens } from '../../common/access-token.js';
import { parseEnv } from '../../config/env.js';
import type { PasswordService } from './password.service.js';
import { SessionService } from './session.service.js';

type Token = {
  id: string;
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
};

function setup() {
  const rows: Token[] = [];
  const user = {
    id: randomUUID(),
    email: 'user@example.com',
    passwordHash: 'hash',
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    refreshToken: {
      findUnique: ({ where }: { where: { id?: string; tokenHash?: string } }) =>
        Promise.resolve(
          rows.find((row) =>
            where.id ? row.id === where.id : row.tokenHash === where.tokenHash,
          ) ?? null,
        ),
      create: ({ data }: { data: Omit<Token, 'id' | 'revokedAt'> }) => {
        rows.push({ ...data, id: randomUUID(), revokedAt: null });
        return Promise.resolve();
      },
      update: ({
        where,
        data,
      }: {
        where: { id: string };
        data: { revokedAt: Date };
      }) => {
        const row = rows.find((item) => item.id === where.id)!;
        row.revokedAt = data.revokedAt;
        return Promise.resolve();
      },
      updateMany: ({
        where,
        data,
      }: {
        where: { userId: string; familyId?: string };
        data: { revokedAt: Date };
      }) => {
        rows
          .filter(
            (row) =>
              row.userId === where.userId &&
              (!where.familyId || row.familyId === where.familyId) &&
              !row.revokedAt,
          )
          .forEach((row) => {
            row.revokedAt = data.revokedAt;
          });
        return Promise.resolve();
      },
    },
  };
  const db = {
    user: {
      findUnique: ({ where }: { where: { email: string } }) =>
        Promise.resolve(where.email === user.email ? user : null),
    },
    $transaction: async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaClient;
  const verifyPassword = vi.fn().mockResolvedValue(true);
  const passwords = { verify: verifyPassword } as unknown as PasswordService;
  const access = {
    sign: vi.fn().mockResolvedValue('access'),
  } as unknown as AccessTokens;
  const logger = { warn: vi.fn() } as unknown as ReturnType<
    typeof createLogger
  >;
  const env = parseEnv({
    DATABASE_URL: 'postgresql://localhost/db',
    REDIS_URL: 'redis://localhost',
    JWT_PRIVATE_KEY: 'test',
    JWT_KID: 'test',
  });
  return {
    rows,
    user,
    logger,
    verifyPassword,
    service: new SessionService(db, passwords, access, env, logger, 'dummy'),
  };
}

describe('refresh token sessions', () => {
  it('uses the same credential error and password verification for unknown users', async () => {
    const { user, verifyPassword, service } = setup();
    verifyPassword.mockResolvedValue(false);
    await expect(
      service.login(user.email, 'wrong password'),
    ).rejects.toMatchObject({
      status: 401,
      message: 'Invalid credentials',
    });
    await expect(
      service.login('missing@example.com', 'wrong password'),
    ).rejects.toMatchObject({
      status: 401,
      message: 'Invalid credentials',
    });
    expect(verifyPassword).toHaveBeenNthCalledWith(1, 'hash', 'wrong password');
    expect(verifyPassword).toHaveBeenNthCalledWith(
      2,
      'dummy',
      'wrong password',
    );
  });

  it('rotates and revokes the whole family on replay', async () => {
    const { rows, service, logger } = setup();
    const first = await service.login('user@example.com', 'password');
    expect(rows[0]!.tokenHash).toBe(
      createHash('sha256').update(first.token).digest('hex'),
    );
    const second = await service.refresh(first.token);
    expect(second.token).not.toBe(first.token);
    await expect(service.refresh(first.token)).rejects.toMatchObject({
      status: 401,
    });
    expect(logger.warn).toHaveBeenCalledOnce();
    await expect(service.refresh(second.token)).rejects.toMatchObject({
      status: 401,
    });
    expect(rows.every((row) => row.revokedAt)).toBe(true);
  });

  it('rejects expired tokens', async () => {
    const { rows, service } = setup();
    const first = await service.login('user@example.com', 'password');
    rows[0]!.expiresAt = new Date(0);
    await expect(service.refresh(first.token)).rejects.toMatchObject({
      status: 401,
    });
    expect(rows).toHaveLength(1);
  });

  it('logs out one family and then all remaining sessions', async () => {
    const { user, service } = setup();
    const first = await service.login(user.email, 'password');
    const second = await service.login(user.email, 'password');
    await service.logout(first.token);
    await expect(service.refresh(first.token)).rejects.toMatchObject({
      status: 401,
    });
    const rotated = await service.refresh(second.token);
    await service.logoutAll(user.id);
    await expect(service.refresh(rotated.token)).rejects.toMatchObject({
      status: 401,
    });
  });
});
