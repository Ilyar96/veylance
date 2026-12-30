import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';
import { MonitorSchema } from '../projects/monitor.js';
import { EVENT_NAMES } from './events.js';

export const SSL_CHECK_JOB_NAME = 'ssl.check';

export const SslCheckJobSchema = z
  .object({
    monitor: MonitorSchema,
    projectId: IdSchema,
    ownerId: IdSchema,
    correlationId: z.string().min(1),
    monitorRevision: IdSchema.optional(),
  })
  .strict()
  .refine((value) => value.monitor.projectId === value.projectId);

export type SslCheckJob = z.infer<typeof SslCheckJobSchema>;

export const SslExpiringSchema = z
  .object({
    type: z.literal(EVENT_NAMES.SSL_EXPIRING),
    monitorId: IdSchema,
    projectId: IdSchema,
    ownerId: IdSchema,
    monitorName: z.string().min(1),
    host: z.string().min(1),
    expiresAt: IsoDateTimeSchema,
    daysRemaining: z.number().int(),
    threshold: z.union([
      z.literal(30),
      z.literal(14),
      z.literal(7),
      z.literal(1),
    ]),
    fingerprint: z.string().min(1),
    correlationId: z.string().min(1),
  })
  .strict();

export type SslExpiring = z.infer<typeof SslExpiringSchema>;
