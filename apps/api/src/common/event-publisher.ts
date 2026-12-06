import { randomUUID } from 'node:crypto';
import { Global, Module } from '@nestjs/common';
import type { MonitorEvent } from '@veylance/contracts';
import { withJobCorrelation } from '@veylance/observability';

export const EVENT_PUBLISHER = Symbol('EVENT_PUBLISHER');

export interface EventPublisher {
  publish(event: MonitorEvent): Promise<void>;
}

export class InProcessEventBus implements EventPublisher {
  private readonly listeners = new Set<
    (event: MonitorEvent) => Promise<void>
  >();

  async publish(event: MonitorEvent): Promise<void> {
    await Promise.all([...this.listeners].map((listener) => listener(event)));
  }

  subscribe(listener: (event: MonitorEvent) => Promise<void>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

@Global()
@Module({
  providers: [
    InProcessEventBus,
    { provide: EVENT_PUBLISHER, useExisting: InProcessEventBus },
  ],
  exports: [EVENT_PUBLISHER, InProcessEventBus],
})
export class EventBusModule {}

export function eventEnvelope() {
  return withJobCorrelation({
    eventId: randomUUID(),
    version: 1 as const,
    occurredAt: new Date().toISOString(),
  });
}
