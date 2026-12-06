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
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import type { Queue } from 'bullmq';
import { InProcessEventBus } from '../../common/event-publisher.js';

export const CHECKS_QUEUE = Symbol('CHECKS_QUEUE');
export const MONITORING_DB = Symbol('MONITORING_DB');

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
      });
      await this.queue.removeJobScheduler(monitorId);
      return;
    }
    const { monitor, ownerId } = event.payload;
    if (!monitor.enabled) {
      await this.queue.removeJobScheduler(monitor.id);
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
  }
}
