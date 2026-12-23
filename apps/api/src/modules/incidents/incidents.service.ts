import { Inject, NotFoundException } from '@nestjs/common';
import {
  IncidentSchema,
  IncidentTimelineEventSchema,
  type CursorPage,
  type Incident,
  type IncidentListQuery,
  type IncidentTimelineEvent,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { z } from 'zod';
import { cursorPage, decodeCursor } from '../../common/cursor-pagination.js';

export const INCIDENTS_DB = Symbol('INCIDENTS_DB');

const incidentSelect = {
  id: true,
  monitorId: true,
  projectId: true,
  monitorName: true,
  monitorUrl: true,
  reason: true,
  startedAt: true,
  resolvedAt: true,
  acknowledgedAt: true,
  acknowledgedBy: true,
} as const;

function present(row: {
  id: string;
  monitorId: string;
  projectId: string;
  monitorName: string;
  monitorUrl: string;
  reason: string;
  startedAt: Date;
  resolvedAt: Date | null;
  acknowledgedAt: Date | null;
  acknowledgedBy: string | null;
}): Incident {
  return IncidentSchema.parse({
    ...row,
    startedAt: row.startedAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
  });
}

export class IncidentsService {
  constructor(@Inject(INCIDENTS_DB) private readonly db: PrismaClient) {}

  async list(
    ownerId: string,
    projectId: string,
    query: IncidentListQuery,
  ): Promise<CursorPage<Incident>> {
    const project = await this.db.incidentProjectOwnership.findFirst({
      where: { projectId, ownerId },
    });
    if (!project) throw new NotFoundException();
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
    const rows = await this.db.incident.findMany({
      where: {
        ownerId,
        projectId,
        ...(query.monitorId && { monitorId: query.monitorId }),
        ...(query.status === 'open' && { resolvedAt: null }),
        ...(query.status === 'closed' && { resolvedAt: { not: null } }),
        ...(cursor && {
          OR: [
            { startedAt: { lt: cursor.createdAt } },
            { startedAt: cursor.createdAt, id: { lt: cursor.id } },
          ],
        }),
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      select: incidentSelect,
    });
    const page = cursorPage(
      rows.map((row) => ({ ...row, createdAt: row.startedAt })),
      query.limit,
    );
    return { items: page.items.map(present), nextCursor: page.nextCursor };
  }

  async get(ownerId: string, id: string): Promise<Incident> {
    const incident = await this.db.incident.findFirst({
      where: { id, ownerId },
      select: incidentSelect,
    });
    if (!incident) throw new NotFoundException();
    return present(incident);
  }

  async events(ownerId: string, id: string): Promise<IncidentTimelineEvent[]> {
    await this.get(ownerId, id);
    const events = await this.db.incidentEvent.findMany({
      where: { incidentId: id, incident: { ownerId } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return events.map((event) =>
      IncidentTimelineEventSchema.parse({
        id: event.id,
        incidentId: event.incidentId,
        type: event.type,
        createdAt: event.createdAt.toISOString(),
        authorId:
          event.type === 'incident.acknowledged'
            ? z.object({ authorId: z.uuid() }).parse(event.data).authorId
            : null,
      }),
    );
  }

  async acknowledge(ownerId: string, id: string): Promise<Incident> {
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM incidents.incidents
        WHERE id = ${id}::uuid AND owner_id = ${ownerId}::uuid FOR UPDATE
      `;
      if (!rows.length) throw new NotFoundException();
      const incident = await tx.incident.findUniqueOrThrow({
        where: { id },
        select: incidentSelect,
      });
      if (incident.acknowledgedAt) return present(incident);
      const acknowledgedAt = new Date();
      const updated = await tx.incident.update({
        where: { id },
        data: { acknowledgedAt, acknowledgedBy: ownerId },
        select: incidentSelect,
      });
      await tx.incidentEvent.create({
        data: {
          incidentId: id,
          type: 'incident.acknowledged',
          createdAt: acknowledgedAt,
          data: { authorId: ownerId },
        },
      });
      return present(updated);
    });
  }
}
