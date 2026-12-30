import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  CheckJobSchema,
  SSL_CHECK_JOB_NAME,
  type CheckJob,
  type SslCheckJob,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import type { Queue } from 'bullmq';
import { CHECKS_QUEUE, MONITORING_DB, SSL_CHECKS_QUEUE } from './tokens.js';

type SslQueue = Pick<
  Queue<SslCheckJob>,
  'upsertJobScheduler' | 'getJobScheduler'
>;

export async function scheduleSsl(
  queue: Pick<SslQueue, 'upsertJobScheduler'>,
  data: SslCheckJob,
): Promise<void> {
  await queue.upsertJobScheduler(
    data.monitor.id,
    { every: 86_400_000 },
    {
      name: SSL_CHECK_JOB_NAME,
      data,
      opts: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    },
  );
}

@Injectable()
export class SslScheduleRecovery implements OnModuleInit {
  constructor(
    @Inject(CHECKS_QUEUE)
    private readonly checks: Pick<Queue<CheckJob>, 'getJobSchedulers'>,
    @Inject(SSL_CHECKS_QUEUE) private readonly ssl: SslQueue,
    @Inject(MONITORING_DB) private readonly db: PrismaClient,
  ) {}

  async onModuleInit(): Promise<void> {
    const size = 100;
    for (let offset = 0; ; offset += size) {
      const schedulers = await this.checks.getJobSchedulers(
        offset,
        offset + size - 1,
        true,
      );
      for (const scheduler of schedulers) {
        const parsed = CheckJobSchema.safeParse(scheduler.template?.data);
        if (!parsed.success)
          throw new Error(`Invalid check scheduler ${scheduler.key}`);
        const { monitor, projectId, ownerId, correlationId, monitorRevision } =
          parsed.data;
        if (!monitor.enabled || new URL(monitor.url).protocol !== 'https:')
          continue;
        await this.db.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${monitor.id}, 1))`;
          const deleted = await tx.deletedMonitor.findUnique({
            where: { monitorId: monitor.id },
          });
          const config = await tx.monitorConfig.findUnique({
            where: { monitorId: monitor.id },
          });
          const existing = await this.ssl.getJobScheduler(monitor.id);
          if (
            existing ||
            deleted ||
            !config ||
            !config.enabled ||
            config.revision !== (monitorRevision ?? null) ||
            config.updatedAt.getTime() !== new Date(monitor.updatedAt).getTime()
          )
            return;
          await scheduleSsl(this.ssl, {
            monitor,
            projectId,
            ownerId,
            correlationId,
            monitorRevision,
          });
        });
      }
      if (schedulers.length < size) break;
    }
  }
}
