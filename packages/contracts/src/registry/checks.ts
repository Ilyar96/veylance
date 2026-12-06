import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';
import { MonitorSchema } from '../projects/monitor.js';

export const CHECK_JOB_NAME = 'check';

export const CheckJobSchema = z
  .object({
    monitor: MonitorSchema,
    projectId: IdSchema,
    ownerId: IdSchema,
    correlationId: z.string().min(1),
    monitorRevision: IdSchema.optional(),
    isRecheck: z.boolean(),
    confirmation: z
      .object({
        checkedAt: IsoDateTimeSchema,
        attempt: z.union([z.literal(1), z.literal(2)]),
      })
      .strict()
      .optional(),
    checkedAt: IsoDateTimeSchema.optional(),
  })
  .strict()
  .refine((value) => value.monitor.projectId === value.projectId)
  .refine((value) => value.isRecheck === (value.confirmation !== undefined));

export type CheckJob = z.infer<typeof CheckJobSchema>;
