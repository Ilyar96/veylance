import { z } from 'zod';
import { IdSchema } from '../common/index.js';
import { CheckCompletedSchema } from './check-completed.js';
import { EVENT_NAMES } from './events.js';
import { IncidentEventSchema } from './incident-event.js';

export const REALTIME_CHANNEL = 'veylance:realtime';

export const SOCKET_EVENT_NAMES = {
  SUBSCRIBE: 'project.subscribe',
  UNSUBSCRIBE: 'project.unsubscribe',
  CHECK_COMPLETED: EVENT_NAMES.CHECK_COMPLETED,
  INCIDENT_OPENED: EVENT_NAMES.INCIDENT_OPENED,
  INCIDENT_RESOLVED: EVENT_NAMES.INCIDENT_RESOLVED,
} as const;

export const ProjectSubscriptionSchema = z
  .object({ projectId: IdSchema })
  .strict();
export const RealtimeEventSchema = z.union([
  CheckCompletedSchema,
  IncidentEventSchema,
]);

export type ProjectSubscription = z.infer<typeof ProjectSubscriptionSchema>;
export type RealtimeEvent = z.infer<typeof RealtimeEventSchema>;

export interface ProjectAccess {
  hasAccess(ownerId: string, projectId: string): Promise<boolean>;
}
