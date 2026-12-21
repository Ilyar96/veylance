import { randomUUID } from 'node:crypto';
import {
  CheckCompletedSchema,
  EVENT_NAMES,
  IncidentEventSchema,
  type CheckCompleted,
  type IncidentEvent,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { UnrecoverableError } from 'bullmq';
import { incidentAction } from './incident-state.js';

export async function processIncident(
  input: CheckCompleted,
  db: PrismaClient,
  notifications: {
    add(
      name: string,
      data: IncidentEvent,
      options: { jobId: string },
    ): Promise<unknown>;
  },
): Promise<void> {
  const parsed = CheckCompletedSchema.safeParse(input);
  if (!parsed.success) throw new UnrecoverableError('Invalid event data');
  const event = parsed.data;
  const checkedAt = new Date(event.checkedAt);
  const key = { monitorId: event.monitorId, checkedAt };

  const notification = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${event.monitorId}, 2))`;
    const previous = await tx.incidentCheck.findUnique({
      where: { monitorId_checkedAt: key },
    });
    if (previous) {
      return previous.notification === null
        ? null
        : IncidentEventSchema.parse(previous.notification);
    }

    const latest = await tx.incidentCheck.findFirst({
      where: { monitorId: event.monitorId },
      orderBy: { checkedAt: 'desc' },
    });
    if (latest && latest.checkedAt > checkedAt) {
      await tx.incidentCheck.create({ data: key });
      return null;
    }

    const open = await tx.incident.findFirst({
      where: { monitorId: event.monitorId, resolvedAt: null },
    });
    const action = incidentAction(open !== null, event.status);
    let result: IncidentEvent | null = null;
    if (action === 'open') {
      if (!event.reason) throw new Error('Missing incident reason');
      const id = randomUUID();
      const inserted = await tx.incident.createMany({
        data: [
          {
            id,
            monitorId: event.monitorId,
            projectId: event.projectId,
            ownerId: event.ownerId,
            monitorName: event.monitorName,
            monitorUrl: event.monitorUrl,
            reason: event.reason,
            startedAt: checkedAt,
          },
        ],
        skipDuplicates: true,
      });
      if (inserted.count === 1) {
        result = {
          type: EVENT_NAMES.INCIDENT_OPENED,
          incidentId: id,
          monitorId: event.monitorId,
          projectId: event.projectId,
          ownerId: event.ownerId,
          monitorName: event.monitorName,
          monitorUrl: event.monitorUrl,
          reason: event.reason,
          startedAt: checkedAt.toISOString(),
          resolvedAt: null,
          duration: null,
          correlationId: event.correlationId,
        };
      }
    } else if (action === 'resolve' && open) {
      await tx.incident.update({
        where: { id: open.id },
        data: { resolvedAt: checkedAt },
      });
      result = {
        type: EVENT_NAMES.INCIDENT_RESOLVED,
        incidentId: open.id,
        monitorId: open.monitorId,
        projectId: open.projectId,
        ownerId: open.ownerId,
        monitorName: open.monitorName,
        monitorUrl: open.monitorUrl,
        reason: open.reason,
        startedAt: open.startedAt.toISOString(),
        resolvedAt: checkedAt.toISOString(),
        duration: checkedAt.getTime() - open.startedAt.getTime(),
        correlationId: event.correlationId,
      };
    }
    if (result) {
      result = IncidentEventSchema.parse(result);
      await tx.incidentEvent.create({
        data: {
          incidentId: result.incidentId,
          type: result.type,
          data: result,
          createdAt: checkedAt,
        },
      });
    }
    await tx.incidentCheck.create({
      data: { ...key, ...(result ? { notification: result } : {}) },
    });
    return result;
  });

  if (notification) {
    await notifications.add(notification.type, notification, {
      jobId: `${notification.incidentId}-${notification.type}`,
    });
  }
}
