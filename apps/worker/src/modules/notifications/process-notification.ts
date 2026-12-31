import {
  DELIVERY_JOB,
  DeliveryJobSchema,
  EmailSettingsSchema,
  NotificationEventSchema,
  EVENT_NAMES,
  TEST_JOB,
  TelegramSettingsSchema,
  TestJobSchema,
  type DeliveryJob,
  type NotificationEvent,
  type TestJob,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { UnrecoverableError, type Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { TelegramPermanentError, TelegramRetryableError } from './telegram.js';

export async function processNotification(
  job: { name: string; data: unknown; attemptsStarted?: number },
  db: PrismaClient,
  queue: Pick<Queue<DeliveryJob>, 'add'>,
  sendEmail: (to: string, event?: NotificationEvent) => Promise<void>,
  sendTelegram?: (chatId: string, event?: NotificationEvent) => Promise<void>,
) {
  if (job.name === DELIVERY_JOB || job.name === TEST_JOB) {
    const parsed = (
      job.name === TEST_JOB ? TestJobSchema : DeliveryJobSchema
    ).safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError('Invalid delivery');
    return deliver(
      parsed.data,
      db,
      sendEmail,
      sendTelegram,
      job.attemptsStarted === 1,
    );
  }
  const parsed = NotificationEventSchema.safeParse(job.data);
  if (!parsed.success || parsed.data.type !== job.name)
    throw new UnrecoverableError('Invalid notification event');
  const event = parsed.data;
  const channels = await db.notificationChannel.findMany({
    where: {
      projectId: event.projectId,
      ownerId: event.ownerId,
      enabled: true,
    },
    select: { id: true },
  });
  for (const { id } of channels) {
    await queue.add(
      DELIVERY_JOB,
      { channelId: id, event, correlationId: event.correlationId },
      {
        jobId:
          event.type === EVENT_NAMES.SSL_EXPIRING
            ? `${event.monitorId}-${event.fingerprint.replaceAll(':', '')}-${event.threshold}-${id}-${event.type}`
            : `${event.incidentId}-${id}-${event.type}`,
      },
    );
  }
}

async function deliver(
  job: DeliveryJob | TestJob,
  db: PrismaClient,
  sendEmail: (to: string, event?: NotificationEvent) => Promise<void>,
  sendTelegram?: (chatId: string, event?: NotificationEvent) => Promise<void>,
  isNewJob = false,
) {
  const event = 'event' in job ? job.event : undefined;
  const channel = await db.notificationChannel.findFirst({
    where: {
      id: job.channelId,
      ...('event' in job
        ? {
            projectId: job.event.projectId,
            ownerId: job.event.ownerId,
            enabled: true,
          }
        : { ownerId: job.ownerId }),
    },
    select: { settings: true, type: true },
  });
  if (!channel) return;
  if (channel.settings === null)
    throw new UnrecoverableError('Invalid notification settings');
  const channelSettings = channel.settings;
  if (channel.type === 'email') {
    if (!EmailSettingsSchema.safeParse(channel.settings).success)
      throw new UnrecoverableError('Invalid email settings');
  } else if (!TelegramSettingsSchema.safeParse(channel.settings).success) {
    throw new UnrecoverableError('Invalid Telegram settings');
  }

  // Only the insert winner or a single retry of a failed attempt may send.
  const key =
    'testId' in job
      ? { id: job.testId }
      : job.event.type === EVENT_NAMES.SSL_EXPIRING
        ? {
            monitorId: job.event.monitorId,
            fingerprint: job.event.fingerprint,
            threshold: job.event.threshold,
            channelId: job.channelId,
          }
        : {
            incidentId: job.event.incidentId,
            channelId: job.channelId,
            eventType: job.event.type,
          };
  const [created] = await db.notificationDelivery.createManyAndReturn({
    data: {
      id: 'testId' in job ? job.testId : randomUUID(),
      channelId: job.channelId,
      incidentId:
        event && event.type !== EVENT_NAMES.SSL_EXPIRING
          ? event.incidentId
          : null,
      monitorId:
        event?.type === EVENT_NAMES.SSL_EXPIRING ? event.monitorId : null,
      fingerprint:
        event?.type === EVENT_NAMES.SSL_EXPIRING ? event.fingerprint : null,
      threshold:
        event?.type === EVENT_NAMES.SSL_EXPIRING ? event.threshold : null,
      eventType: event?.type ?? TEST_JOB,
      status: 'sending',
    },
    skipDuplicates: true,
    select: { id: true },
  });
  let id = created?.id;
  if (!id) {
    if (isNewJob) {
      const existing = await db.notificationDelivery.findFirst({
        where: key,
        select: { status: true },
      });
      if (existing?.status === 'failed' || existing?.status === 'sent') return;
    }
    const [retry] = await db.notificationDelivery.updateManyAndReturn({
      where: { ...key, status: 'failed' },
      data: { status: 'sending', attempts: { increment: 1 }, lastError: null },
      select: { id: true },
    });
    if (!retry) {
      const existing = await db.notificationDelivery.findFirst({
        where: key,
        select: { status: true },
      });
      if (existing?.status === 'sent') return;
      throw new Error('Delivery already in progress or outcome unknown');
    }
    id = retry.id;
  }
  try {
    if (channel.type === 'email') {
      const settings = EmailSettingsSchema.parse(channel.settings);
      await sendEmail(settings.email, event);
    } else {
      const settings = TelegramSettingsSchema.parse(channel.settings);
      if (!sendTelegram)
        throw new UnrecoverableError('Telegram sender is unavailable');
      await sendTelegram(settings.chatId, event);
    }
  } catch (error) {
    const recipientRejected =
      channel.type === 'email' &&
      error instanceof Error &&
      'code' in error &&
      error.code === 'EENVELOPE' &&
      'responseCode' in error &&
      typeof error.responseCode === 'number' &&
      error.responseCode >= 500 &&
      error.responseCode < 600 &&
      'command' in error &&
      typeof error.command === 'string' &&
      error.command.startsWith('RCPT TO');
    const disableReason = recipientRejected
      ? 'SMTP_RECIPIENT_REJECTED'
      : error instanceof TelegramPermanentError && error.disableChannel
        ? 'TELEGRAM_CHAT_UNAVAILABLE'
        : null;
    const code =
      disableReason ??
      (error instanceof TelegramPermanentError
        ? 'TELEGRAM_PERMANENT'
        : error instanceof TelegramRetryableError
          ? error.code
          : error instanceof UnrecoverableError
            ? 'INVALID_SETTINGS'
            : error instanceof Error &&
                'code' in error &&
                typeof error.code === 'string' &&
                /^[A-Z_]{2,32}$/.test(error.code)
              ? error.code
              : channel.type === 'email'
                ? 'SMTP_ERROR'
                : 'TELEGRAM_ERROR');
    await db.$transaction(async (tx) => {
      await tx.notificationDelivery.update({
        where: { id },
        data: { status: 'failed', lastError: code },
      });
      if (disableReason) {
        await tx.notificationChannel.updateMany({
          where: {
            id: job.channelId,
            type: channel.type,
            enabled: true,
            settings: { equals: channelSettings },
          },
          data: { enabled: false, disabledReason: disableReason },
        });
      }
    });
    if (disableReason || error instanceof TelegramPermanentError)
      throw new UnrecoverableError(`Delivery failed permanently: ${code}`);
    if (
      error instanceof TelegramRetryableError ||
      error instanceof UnrecoverableError
    )
      throw error;
    throw new Error(
      channel.type === 'email'
        ? `SMTP delivery failed: ${code}`
        : `Telegram delivery failed: ${code}`,
    );
  }
  await db.notificationDelivery.update({
    where: { id },
    data: { status: 'sent', sentAt: new Date() },
  });
}
