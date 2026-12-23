import {
  DELIVERY_JOB,
  DeliveryJobSchema,
  EmailSettingsSchema,
  IncidentEventSchema,
  TEST_JOB,
  TestJobSchema,
  type DeliveryJob,
  type IncidentEvent,
  type TestJob,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { UnrecoverableError, type Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';

export async function processNotification(
  job: { name: string; data: unknown },
  db: PrismaClient,
  queue: Pick<Queue<DeliveryJob>, 'add'>,
  send: (to: string, event?: IncidentEvent) => Promise<void>,
) {
  if (job.name === DELIVERY_JOB || job.name === TEST_JOB) {
    const parsed = (
      job.name === TEST_JOB ? TestJobSchema : DeliveryJobSchema
    ).safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError('Invalid delivery');
    return deliver(parsed.data, db, send);
  }
  const parsed = IncidentEventSchema.safeParse(job.data);
  if (!parsed.success || parsed.data.type !== job.name)
    throw new UnrecoverableError('Invalid incident event');
  const event = parsed.data;
  const channels = await db.notificationChannel.findMany({
    where: {
      projectId: event.projectId,
      ownerId: event.ownerId,
      enabled: true,
      type: 'email',
    },
    select: { id: true },
  });
  for (const { id } of channels) {
    await queue.add(
      DELIVERY_JOB,
      { channelId: id, event, correlationId: event.correlationId },
      {
        jobId: `${event.incidentId}-${id}-${event.type}`,
      },
    );
  }
}

async function deliver(
  job: DeliveryJob | TestJob,
  db: PrismaClient,
  send: (to: string, event?: IncidentEvent) => Promise<void>,
) {
  const event = 'event' in job ? job.event : undefined;
  const channel = await db.notificationChannel.findFirst({
    where: {
      id: job.channelId,
      type: 'email',
      ...('event' in job
        ? {
            projectId: job.event.projectId,
            ownerId: job.event.ownerId,
            enabled: true,
          }
        : { ownerId: job.ownerId }),
    },
    select: { settings: true },
  });
  if (!channel) return;
  const settings = EmailSettingsSchema.safeParse(channel.settings);
  if (!settings.success) throw new UnrecoverableError('Invalid email settings');

  // Only the insert winner or a single retry of a failed attempt may send.
  const key =
    'testId' in job
      ? { id: job.testId }
      : {
          incidentId: job.event.incidentId,
          channelId: job.channelId,
          eventType: job.event.type,
        };
  const [created] = await db.notificationDelivery.createManyAndReturn({
    data: {
      id: 'testId' in job ? job.testId : randomUUID(),
      channelId: job.channelId,
      incidentId: event?.incidentId ?? null,
      eventType: event?.type ?? TEST_JOB,
      status: 'sending',
    },
    skipDuplicates: true,
    select: { id: true },
  });
  let id = created?.id;
  if (!id) {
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
    await send(settings.data.email, event);
  } catch (error) {
    const code =
      error instanceof Error &&
      'code' in error &&
      typeof error.code === 'string' &&
      /^[A-Z_]{2,32}$/.test(error.code)
        ? error.code
        : 'SMTP_ERROR';
    await db.notificationDelivery.update({
      where: { id },
      data: { status: 'failed', lastError: code },
    });
    throw new Error(`SMTP delivery failed: ${code}`);
  }
  await db.notificationDelivery.update({
    where: { id },
    data: { status: 'sent', sentAt: new Date() },
  });
}
