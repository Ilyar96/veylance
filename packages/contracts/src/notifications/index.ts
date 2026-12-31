import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';
import { IncidentEventSchema } from '../registry/incident-event.js';
import { SslExpiringSchema } from '../registry/ssl.js';

export const EmailSettingsSchema = z.strictObject({
  email: z.email().max(254),
});
export const SetChannelEnabledSchema = z.strictObject({ enabled: z.boolean() });
export const TelegramAvailabilitySchema = z.strictObject({
  available: z.boolean(),
});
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
export const TelegramSettingsSchema = z.strictObject({
  chatId: z.string().regex(/^-?\d+$/),
});
export const TelegramChannelSchema = z.strictObject({
  id: IdSchema,
  projectId: IdSchema,
  type: z.literal('telegram'),
  settings: TelegramSettingsSchema,
  enabled: z.boolean(),
  disabledReason: z.string().nullable(),
  verifiedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});
export const NotificationChannelSchema = z.discriminatedUnion('type', [
  EmailChannelSchema,
  TelegramChannelSchema,
]);
export const TelegramLinkSchema = z.strictObject({
  id: IdSchema,
  url: z.url(),
  expiresAt: IsoDateTimeSchema,
});
export const TelegramLinkStatusSchema = z.strictObject({
  state: z.enum(['pending', 'connected', 'expired']),
  channelId: IdSchema.nullable(),
});

export const DELIVERY_JOB = 'notification.deliver';
export const TEST_JOB = 'notification.test';
export const NotificationEventSchema = z.union([
  IncidentEventSchema,
  SslExpiringSchema,
]);
export const DeliveryJobSchema = z.strictObject({
  channelId: IdSchema,
  event: NotificationEventSchema,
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
export type NotificationEvent = z.infer<typeof NotificationEventSchema>;
