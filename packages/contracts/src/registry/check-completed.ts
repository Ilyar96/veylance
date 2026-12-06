import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';
import { EVENT_NAMES } from './events.js';

export const CheckCompletedSchema = z
  .object({
    type: z.literal(EVENT_NAMES.CHECK_COMPLETED),
    monitorId: IdSchema,
    projectId: IdSchema,
    ownerId: IdSchema,
    monitorName: z.string().min(1),
    monitorUrl: z.url(),
    checkedAt: IsoDateTimeSchema,
    status: z.enum(['up', 'degraded', 'down']),
    reason: z
      .enum([
        'timeout',
        'dns',
        'tls',
        'connection',
        'ssrf',
        'redirect',
        'status',
        'keyword',
      ])
      .nullable(),
    statusCode: z.number().int().nullable(),
    duration: z.number().nonnegative(),
    correlationId: z.string().min(1),
  })
  .strict()
  .refine((value) => (value.status === 'down') === (value.reason !== null));

export type CheckCompleted = z.infer<typeof CheckCompletedSchema>;
