import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';
import { IncidentEventSchema } from '../registry/incident-event.js';

export const EmailSettingsSchema = z.strictObject({
  email: z.email().max(254),
});
export const SetChannelEnabledSchema = z.strictObject({ enabled: z.boolean() });
export const EmailChannelSchema = z.strictObject({
  id: IdSchema,
  projectId: IdSchema,
  type: z.literal('email'),
  settings: EmailSettingsSchema,
  enabled: z.boolean(),
  disabledReason: z.string().nullable(),
  verifiedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});

export const DELIVERY_JOB = 'notification.deliver';
export const TEST_JOB = 'notification.test';
export const DeliveryJobSchema = z.strictObject({
  channelId: IdSchema,
  event: IncidentEventSchema,
  correlationId: z.string().min(1),
});
export const TestJobSchema = z.strictObject({
  channelId: IdSchema,
  ownerId: IdSchema,
  testId: IdSchema,
  correlationId: z.string().min(1),
});
export type TestJob = z.infer<typeof TestJobSchema>;
export type DeliveryJob = z.infer<typeof DeliveryJobSchema>;
