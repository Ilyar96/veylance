import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';
import { CursorPaginationQuerySchema } from '../pagination/index.js';

const monitorFields = {
  name: z.string().trim().min(1).max(200),
  url: z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .regex(
      /^https?:\/\/[^\\/?#@]+(?:[\\/?#]|$)/i,
      'Must be an HTTP(S) URL without credentials',
    ),
  method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']),
  intervalSeconds: z.number().int().min(30).max(86400),
  timeoutSeconds: z.number().int().min(1).max(300),
  expectedStatusCodes: z
    .array(z.number().int().min(100).max(599))
    .min(1)
    .max(100),
  headers: z
    .record(
      z
        .string()
        .min(1)
        .max(128)
        .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/),
      z
        .string()
        .max(4096)
        .regex(/^[^\r\n]*$/),
    )
    .refine(
      (headers) => Object.keys(headers).length <= 50,
      'At most 50 headers',
    ),
  body: z.string().max(16384).nullable(),
  keyword: z.string().max(1024).nullable(),
};

const monitorInput = z.object(monitorFields).strict();
export const CreateMonitorRequestSchema = monitorInput.refine(
  (value) => value.timeoutSeconds < value.intervalSeconds,
  { path: ['timeoutSeconds'], message: 'Timeout must be less than interval' },
);
export const UpdateMonitorRequestSchema = monitorInput
  .partial()
  .strict()
  .refine(
    (value) => Object.keys(value).length > 0,
    'At least one field is required',
  )
  .refine(
    (value) =>
      value.timeoutSeconds === undefined ||
      value.intervalSeconds === undefined ||
      value.timeoutSeconds < value.intervalSeconds,
    { path: ['timeoutSeconds'], message: 'Timeout must be less than interval' },
  );
export const MonitorStatusSchema = z.enum(['active', 'paused']);
export const MonitorListQuerySchema = CursorPaginationQuerySchema.extend({
  status: MonitorStatusSchema.optional(),
});
export const MonitorSchema = monitorInput.extend({
  id: IdSchema,
  projectId: IdSchema,
  enabled: z.boolean(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export type CreateMonitorRequest = z.infer<typeof CreateMonitorRequestSchema>;
export type UpdateMonitorRequest = z.infer<typeof UpdateMonitorRequestSchema>;
export type MonitorListQuery = z.infer<typeof MonitorListQuerySchema>;
export type Monitor = z.infer<typeof MonitorSchema>;
