import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  CHECK_JOB_NAME,
  EVENT_NAMES,
  type CheckJob,
  type MonitorEvent,
  type SslCheckJob,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import type { Queue } from 'bullmq';
import { InProcessEventBus } from '../../common/event-publisher.js';
import { scheduleSsl } from './ssl-schedules.js';
import { CHECKS_QUEUE, MONITORING_DB, SSL_CHECKS_QUEUE } from './tokens.js';

export { CHECKS_QUEUE, MONITORING_DB, SSL_CHECKS_QUEUE } from './tokens.js';

@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private unsubscribe?: () => void;

  constructor(
    @Inject(CHECKS_QUEUE)
    private readonly queue: Pick<
      Queue<CheckJob>,
      'upsertJobScheduler' | 'removeJobScheduler'
    >,
    @Inject(InProcessEventBus) private readonly events: InProcessEventBus,
    @Inject(MONITORING_DB) private readonly db: PrismaClient,
    @Inject(SSL_CHECKS_QUEUE)
    private readonly sslQueue: Pick<
      Queue<SslCheckJob>,
      'upsertJobScheduler' | 'removeJobScheduler'
    >,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.events.subscribe((event) => this.handle(event));
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  async handle(event: MonitorEvent): Promise<void> {
    if (event.type === EVENT_NAMES.MONITOR_DELETED) {
      const monitorId = event.payload.monitorId;
      await this.db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${monitorId}, 1))`;
        await tx.deletedMonitor.upsert({
          where: { monitorId },
          create: { monitorId },
          update: {},
        });
        await tx.monitorState.deleteMany({ where: { monitorId } });
        await tx.checkConfirmation.deleteMany({ where: { monitorId } });
        await tx.monitorConfig.deleteMany({ where: { monitorId } });
        await tx.sslCertificate.deleteMany({ where: { monitorId } });
        await tx.sslExpiryEvent.deleteMany({ where: { monitorId } });
      });
      await this.queue.removeJobScheduler(monitorId);
      await this.sslQueue.removeJobScheduler(monitorId);
      return;
    }
    const { monitor, ownerId } = event.payload;
    const current = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${monitor.id}, 1))`;
      if (
        await tx.deletedMonitor.findUnique({ where: { monitorId: monitor.id } })
      )
        return false;
      const previous = await tx.monitorConfig.findUnique({
        where: { monitorId: monitor.id },
      });
      const updatedAt = new Date(monitor.updatedAt);
      if (previous && previous.updatedAt > updatedAt) return false;
      if (
        !previous ||
        previous.revision !== event.eventId ||
        !monitor.enabled
      ) {
        await tx.checkConfirmation.deleteMany({
          where: { monitorId: monitor.id },
        });
      }
      await tx.monitorConfig.upsert({
        where: { monitorId: monitor.id },
        create: {
          monitorId: monitor.id,
          updatedAt,
          enabled: monitor.enabled,
          revision: event.eventId,
        },
        update: {
          updatedAt,
          enabled: monitor.enabled,
          revision: event.eventId,
        },
      });
      if (new URL(monitor.url).protocol !== 'https:') {
        await tx.sslCertificate.deleteMany({
          where: { monitorId: monitor.id },
        });
      }
      return true;
    });
    if (!current) return;
    if (!monitor.enabled) {
      await this.queue.removeJobScheduler(monitor.id);
      await this.sslQueue.removeJobScheduler(monitor.id);
      return;
    }
    await this.queue.upsertJobScheduler(
      monitor.id,
      { every: monitor.intervalSeconds * 1000 },
      {
        name: CHECK_JOB_NAME,
        data: {
          monitor,
          projectId: monitor.projectId,
          ownerId,
          correlationId: event.correlationId,
          monitorRevision: event.eventId,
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
    if (new URL(monitor.url).protocol === 'https:') {
      await scheduleSsl(this.sslQueue, {
        monitor,
        projectId: monitor.projectId,
        ownerId,
        correlationId: event.correlationId,
        monitorRevision: event.eventId,
      });
    } else {
      await this.sslQueue.removeJobScheduler(monitor.id);
    }
  }
}
