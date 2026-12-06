import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';
import { EVENT_NAMES } from '../registry/events.js';
import { MonitorSchema } from './monitor.js';

const envelope = {
  eventId: IdSchema,
  version: z.literal(1),
  occurredAt: IsoDateTimeSchema,
  correlationId: z.string().min(1),
};
const snapshot = z
  .object({ ownerId: IdSchema, monitor: MonitorSchema })
  .strict();
const identifiers = z
  .object({ ownerId: IdSchema, projectId: IdSchema, monitorId: IdSchema })
  .strict();

export const MonitorEventSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...envelope,
      type: z.literal(EVENT_NAMES.MONITOR_CREATED),
      payload: snapshot,
    })
    .strict(),
  z
    .object({
      ...envelope,
      type: z.literal(EVENT_NAMES.MONITOR_UPDATED),
      payload: snapshot,
    })
    .strict(),
  z
    .object({
      ...envelope,
      type: z.literal(EVENT_NAMES.MONITOR_DELETED),
      payload: identifiers,
    })
    .strict(),
]);

export type MonitorEvent = z.infer<typeof MonitorEventSchema>;
