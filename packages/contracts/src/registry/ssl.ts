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

export const SslCertificateSummarySchema = z.object({
  monitorId: IdSchema,
  origin: z.string().nullable(),
  checkedAt: IsoDateTimeSchema,
  validTo: IsoDateTimeSchema.nullable(),
  expired: z.boolean().nullable(),
  daysRemaining: z.number().int().nullable(),
  issuer: z
    .record(z.string(), z.union([z.string(), z.array(z.string())]))
    .nullable(),
  trustError: z.string().nullable(),
  lastError: z.string().nullable(),
});

export type SslCertificateSummary = z.infer<typeof SslCertificateSummarySchema>;
