import { Inject, UnauthorizedException } from '@nestjs/common';
import type { PrismaClient } from '@veylance/db';
import type { createLogger } from '@veylance/observability';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AccessTokens } from '../../common/access-token.js';
import type { Env } from '../../config/env.js';
import { PasswordService } from './password.service.js';

export const SESSION_DB = Symbol('SESSION_DB');
export const SESSION_ENV = Symbol('SESSION_ENV');
export const SESSION_LOGGER = Symbol('SESSION_LOGGER');
export const DUMMY_HASH = Symbol('DUMMY_HASH');

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

export class SessionService {
  constructor(
    @Inject(SESSION_DB) private readonly db: PrismaClient,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(AccessTokens) private readonly access: AccessTokens,
    @Inject(SESSION_ENV) private readonly env: Env,
    @Inject(SESSION_LOGGER)
    private readonly logger: ReturnType<typeof createLogger>,
    @Inject(DUMMY_HASH) private readonly dummyHash: string,
  ) {}

  async login(email: string, password: string) {
    const user = await this.db.user.findUnique({ where: { email } });
    const valid = await this.passwords.verify(
      user?.passwordHash ?? this.dummyHash,
      password,
    );
    if (!user || !valid) throw new UnauthorizedException('Invalid credentials');
    const token = newToken();
    const accessToken = await this.access.sign(user.id);
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM auth.users WHERE id = ${user.id}::uuid FOR UPDATE`;
      await tx.refreshToken.create({
        data: {
          userId: user.id,
          familyId: randomUUID(),
          tokenHash: hashToken(token),
          expiresAt: this.expiresAt(),
        },
      });
    });
    return { token, accessToken };
  }

  async refresh(token: string) {
    const next = newToken();
    const result = await this.db.$transaction(async (tx) => {
      const found = await tx.refreshToken.findUnique({
        where: { tokenHash: hashToken(token) },
      });
      if (!found) return { status: 'invalid' as const };
      await tx.$queryRaw`SELECT id FROM auth.users WHERE id = ${found.userId}::uuid FOR UPDATE`;
      const current = await tx.refreshToken.findUnique({
        where: { id: found.id },
      });
      if (!current) return { status: 'invalid' as const };
      if (current.revokedAt) {
        await tx.refreshToken.updateMany({
          where: {
            familyId: current.familyId,
            userId: current.userId,
            revokedAt: null,
          },
          data: { revokedAt: new Date() },
        });
        return { status: 'replay' as const, familyId: current.familyId };
      }
      if (current.expiresAt <= new Date())
        return { status: 'invalid' as const };
      const accessToken = await this.access.sign(current.userId);
      await tx.refreshToken.update({
        where: { id: current.id },
        data: { revokedAt: new Date() },
      });
      await tx.refreshToken.create({
        data: {
          userId: current.userId,
          familyId: current.familyId,
          tokenHash: hashToken(next),
          expiresAt: this.expiresAt(),
        },
      });
      return { status: 'ok' as const, accessToken };
    });
    if (result.status === 'replay')
      this.logger.warn(
        { familyId: result.familyId },
        'Refresh token reuse detected',
      );
    if (result.status !== 'ok') throw new UnauthorizedException();
    return { token: next, accessToken: result.accessToken };
  }

  async logout(token: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const found = await tx.refreshToken.findUnique({
        where: { tokenHash: hashToken(token) },
      });
      if (!found) return;
      await tx.$queryRaw`SELECT id FROM auth.users WHERE id = ${found.userId}::uuid FOR UPDATE`;
      await tx.refreshToken.updateMany({
        where: {
          userId: found.userId,
          familyId: found.familyId,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
    });
  }

  async logoutAll(userId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM auth.users WHERE id = ${userId}::uuid FOR UPDATE`;
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
  }

  async me(userId: string) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, createdAt: true, updatedAt: true },
    });
    if (!user) throw new UnauthorizedException();
    return {
      ...user,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    };
  }

  private expiresAt(): Date {
    return new Date(Date.now() + this.env.REFRESH_TTL_SECONDS * 1000);
  }
}
