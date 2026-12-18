import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';
import { CheckCompletedSchema } from './check-completed.js';

export const CurrentMonitorStatusSchema = z.object({
  monitorId: IdSchema,
  status: CheckCompletedSchema.shape.status,
  reason: CheckCompletedSchema.shape.reason,
  checkedAt: IsoDateTimeSchema,
  duration: z.number().nonnegative(),
});

export const CheckHistoryItemSchema = z.object({
  monitorId: IdSchema,
  checkedAt: IsoDateTimeSchema,
  status: CheckCompletedSchema.shape.status,
  reason: CheckCompletedSchema.shape.reason,
  statusCode: z.number().int().nullable(),
  dnsMs: z.number().nonnegative(),
  tcpMs: z.number().nonnegative().nullable(),
  tlsMs: z.number().nonnegative().nullable(),
  ttfbMs: z.number().nonnegative().nullable(),
  totalMs: z.number().nonnegative(),
  error: z.string().nullable(),
  isRecheck: z.boolean(),
});

export type CurrentMonitorStatus = z.infer<typeof CurrentMonitorStatusSchema>;
export type CheckHistoryItem = z.infer<typeof CheckHistoryItemSchema>;
