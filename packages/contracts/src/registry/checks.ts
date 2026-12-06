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
    isRecheck: z.boolean(),
    checkedAt: IsoDateTimeSchema.optional(),
  })
  .strict()
  .refine((value) => value.monitor.projectId === value.projectId);

export type CheckJob = z.infer<typeof CheckJobSchema>;
