import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  EmailChannelSchema,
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

function toChannel(channel: NotificationChannel) {
  return EmailChannelSchema.parse({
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
  ) {}

  async list(ownerId: string, projectId: string) {
    const project = await this.db.notificationProjectOwnership.findFirst({
      where: { ownerId, projectId },
      select: {
        channels: {
          where: { type: 'email' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!project) throw new NotFoundException();
    return project.channels.map(toChannel);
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

  async setEnabled(ownerId: string, id: string, enabled: boolean) {
    const [channel] = await this.db.notificationChannel.updateManyAndReturn({
      where: { id, ownerId, type: 'email' },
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
      where: { id, ownerId, type: 'email' },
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
