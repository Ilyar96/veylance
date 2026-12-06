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
import type { Queue } from 'bullmq';
import { InProcessEventBus } from '../../common/event-publisher.js';

export const CHECKS_QUEUE = Symbol('CHECKS_QUEUE');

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
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.events.subscribe((event) => this.handle(event));
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  async handle(event: MonitorEvent): Promise<void> {
    if (event.type === EVENT_NAMES.MONITOR_DELETED) {
      await this.queue.removeJobScheduler(event.payload.monitorId);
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
        opts: { removeOnComplete: 100, removeOnFail: 100 },
      },
    );
  }
}
