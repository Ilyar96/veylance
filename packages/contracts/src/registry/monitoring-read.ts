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

export const MonitorStatsRangeSchema = z.enum(['24h', '7d', '30d']);

export const MonitorStatsQuerySchema = z.object({
  range: MonitorStatsRangeSchema.default('24h'),
});

const MonitorStatsValuesSchema = z.object({
  checks: z.number().int().nonnegative().safe(),
  uptimePercent: z.number().min(0).max(100).nullable(),
  avgLatencyMs: z.number().nonnegative().nullable(),
  p95LatencyMs: z.number().nonnegative().nullable(),
});

export const MonitorStatsSchema = z.object({
  monitorId: IdSchema,
  range: MonitorStatsRangeSchema,
  from: IsoDateTimeSchema,
  to: IsoDateTimeSchema,
  summary: MonitorStatsValuesSchema,
  points: z.array(
    MonitorStatsValuesSchema.extend({ bucket: IsoDateTimeSchema }),
  ),
});

export type CurrentMonitorStatus = z.infer<typeof CurrentMonitorStatusSchema>;
export type CheckHistoryItem = z.infer<typeof CheckHistoryItemSchema>;
export type MonitorStatsQuery = z.infer<typeof MonitorStatsQuerySchema>;
export type MonitorStats = z.infer<typeof MonitorStatsSchema>;
