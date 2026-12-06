import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Global, Module } from '@nestjs/common';
import type { MonitorEvent } from '@veylance/contracts';
import { withJobCorrelation } from '@veylance/observability';

export const EVENT_PUBLISHER = Symbol('EVENT_PUBLISHER');

export interface EventPublisher {
  publish(event: MonitorEvent): Promise<void>;
}

export class InProcessEventBus implements EventPublisher {
  private readonly emitter = new EventEmitter();

  publish(event: MonitorEvent): Promise<void> {
    this.emitter.emit('event', event);
    return Promise.resolve();
  }

  subscribe(listener: (event: MonitorEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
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
