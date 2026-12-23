import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  NotificationChannelSchema,
  TelegramLinkSchema,
  TelegramLinkStatusSchema,
  TEST_JOB,
  type TestJob,
} from '@veylance/contracts';
import {
  Prisma,
  type NotificationChannel,
  type PrismaClient,
} from '@veylance/db';
import { withJobCorrelation } from '@veylance/observability';
import type { Queue } from 'bullmq';
import type { Env } from '../../config/env.js';

function toChannel(channel: NotificationChannel) {
  return NotificationChannelSchema.parse({
    id: channel.id,
    projectId: channel.projectId,
    type: channel.type,
    settings: channel.settings,
    enabled: channel.enabled,
    disabledReason: channel.disabledReason,
    createdAt: channel.createdAt.toISOString(),
    verifiedAt: channel.verifiedAt?.toISOString() ?? null,
  });
}

export class ChannelsService {
  constructor(
    private readonly db: PrismaClient,
    private readonly queue: Queue<TestJob>,
    private readonly env: Env,
  ) {}

  async list(ownerId: string, projectId: string) {
    const project = await this.db.notificationProjectOwnership.findFirst({
      where: { ownerId, projectId },
      select: {
        channels: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!project) throw new NotFoundException();
    return project.channels.map(toChannel);
  }

  telegramAvailability() {
    return {
      available: Boolean(
        this.env.TELEGRAM_BOT_TOKEN && this.env.TELEGRAM_BOT_USERNAME,
      ),
    };
  }

  async create(ownerId: string, projectId: string, email: string) {
    try {
      const channel = await this.db.notificationChannel.create({
        data: { ownerId, projectId, type: 'email', settings: { email } },
      });
      return toChannel(channel);
    } catch (error) {
      // The composite foreign key checks ownership even during project deletion.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      )
        throw new NotFoundException();
      throw error;
    }
  }

  async createTelegramLink(ownerId: string, projectId: string) {
    if (!this.telegramAvailability().available)
      throw new ServiceUnavailableException(
        'Telegram linking is not configured',
      );

    const project = await this.db.notificationProjectOwnership.findFirst({
      where: { ownerId, projectId },
      select: { projectId: true },
    });
    if (!project) throw new NotFoundException();

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    let link: { id: string; expiresAt: Date };
    try {
      link = await this.db.telegramLinkToken.create({
        data: {
          ownerId,
          projectId,
          tokenHash: createHash('sha256').update(token).digest('hex'),
          expiresAt,
        },
        select: { id: true, expiresAt: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      )
        throw new NotFoundException();
      throw error;
    }
    return TelegramLinkSchema.parse({
      id: link.id,
      url: `https://t.me/${this.env.TELEGRAM_BOT_USERNAME}?start=${token}`,
      expiresAt: link.expiresAt.toISOString(),
    });
  }

  async telegramLinkStatus(ownerId: string, projectId: string, id: string) {
    const link = await this.db.telegramLinkToken.findFirst({
      where: { id, ownerId, projectId },
      select: { expiresAt: true, usedAt: true, channelId: true },
    });
    if (!link) throw new NotFoundException();
    const state = link.usedAt
      ? 'connected'
      : link.expiresAt.getTime() <= Date.now()
        ? 'expired'
        : 'pending';
    return TelegramLinkStatusSchema.parse({
      state,
      channelId: link.channelId,
    });
  }

  async setEnabled(ownerId: string, id: string, enabled: boolean) {
    const [channel] = await this.db.notificationChannel.updateManyAndReturn({
      where: { id, ownerId },
      data: { enabled, disabledReason: enabled ? null : 'manual' },
    });
    if (!channel) throw new NotFoundException();
    return toChannel(channel);
  }

  async remove(ownerId: string, id: string) {
    const { count } = await this.db.notificationChannel.deleteMany({
      where: { id, ownerId },
    });
    if (!count) throw new NotFoundException();
  }

  async test(ownerId: string, id: string) {
    const channel = await this.db.notificationChannel.findFirst({
      where: { id, ownerId },
      select: { id: true },
    });
    if (!channel) throw new NotFoundException();
    const testId = randomUUID();
    await this.queue.add(
      TEST_JOB,
      withJobCorrelation({ channelId: id, ownerId, testId }),
      { jobId: testId },
    );
  }
}
