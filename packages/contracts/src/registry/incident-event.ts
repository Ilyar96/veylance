import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';
import { EVENT_NAMES } from './events.js';

export const IncidentEventSchema = z
  .object({
    type: z.enum([EVENT_NAMES.INCIDENT_OPENED, EVENT_NAMES.INCIDENT_RESOLVED]),
    incidentId: IdSchema,
    monitorId: IdSchema,
    projectId: IdSchema,
    ownerId: IdSchema,
    monitorName: z.string().min(1),
    monitorUrl: z.url(),
    reason: z.string().min(1),
    startedAt: IsoDateTimeSchema,
    resolvedAt: IsoDateTimeSchema.nullable(),
    duration: z.number().nonnegative().nullable(),
    correlationId: z.string().min(1),
  })
  .strict()
  .refine((value) =>
    value.type === EVENT_NAMES.INCIDENT_OPENED
      ? value.resolvedAt === null && value.duration === null
      : value.resolvedAt !== null && value.duration !== null,
  );

export type IncidentEvent = z.infer<typeof IncidentEventSchema>;
