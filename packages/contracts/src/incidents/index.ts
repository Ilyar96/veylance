import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';
import { CursorPaginationQuerySchema } from '../pagination/index.js';

export const IncidentSchema = z.object({
  id: IdSchema,
  monitorId: IdSchema,
  projectId: IdSchema,
  monitorName: z.string(),
  monitorUrl: z.url(),
  reason: z.string(),
  startedAt: IsoDateTimeSchema,
  resolvedAt: IsoDateTimeSchema.nullable(),
  acknowledgedAt: IsoDateTimeSchema.nullable(),
  acknowledgedBy: IdSchema.nullable(),
});

export const IncidentTimelineEventSchema = z.object({
  id: IdSchema,
  incidentId: IdSchema,
  type: z.enum([
    'incident.opened',
    'incident.resolved',
    'incident.acknowledged',
  ]),
  createdAt: IsoDateTimeSchema,
  authorId: IdSchema.nullable(),
});

export const IncidentListQuerySchema = CursorPaginationQuerySchema.extend({
  status: z.enum(['open', 'closed']).optional(),
  monitorId: IdSchema.optional(),
});

export type Incident = z.infer<typeof IncidentSchema>;
export type IncidentTimelineEvent = z.infer<typeof IncidentTimelineEventSchema>;
export type IncidentListQuery = z.output<typeof IncidentListQuerySchema>;
