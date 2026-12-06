import { Inject, NotFoundException } from '@nestjs/common';
import { EVENT_NAMES } from '@veylance/contracts';
import type {
  CursorPage,
  CursorPaginationQuery,
  Project,
  CreateProjectRequest,
  UpdateProjectRequest,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { cursorPage, decodeCursor } from '../../common/cursor-pagination.js';
import {
  EVENT_PUBLISHER,
  eventEnvelope,
  type EventPublisher,
} from '../../common/event-publisher.js';

export const PROJECTS_DB = Symbol('PROJECTS_DB');

function present(project: {
  id: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}): Project {
  return {
    ...project,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

const select = {
  id: true,
  name: true,
  createdAt: true,
  updatedAt: true,
} as const;

export class ProjectsService {
  constructor(
    @Inject(PROJECTS_DB) private readonly db: PrismaClient,
    @Inject(EVENT_PUBLISHER) private readonly events: EventPublisher,
  ) {}

  async create(ownerId: string, input: CreateProjectRequest): Promise<Project> {
    return present(
      await this.db.project.create({
        data: { ownerId, name: input.name },
        select,
      }),
    );
  }

  async list(
    ownerId: string,
    query: CursorPaginationQuery,
  ): Promise<CursorPage<Project>> {
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
    const rows = await this.db.project.findMany({
      where: {
        ownerId,
        ...(cursor && {
          OR: [
            { createdAt: { gt: cursor.createdAt } },
            { createdAt: cursor.createdAt, id: { gt: cursor.id } },
          ],
        }),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
      select,
    });
    const page = cursorPage(rows, query.limit);
    return { items: page.items.map(present), nextCursor: page.nextCursor };
  }

  async get(ownerId: string, id: string): Promise<Project> {
    const project = await this.db.project.findFirst({
      where: { ownerId, id },
      select,
    });
    if (!project) throw new NotFoundException();
    return present(project);
  }

  async update(
    ownerId: string,
    id: string,
    input: UpdateProjectRequest,
  ): Promise<Project> {
    const [project] = await this.db.project.updateManyAndReturn({
      where: { ownerId, id },
      data: { name: input.name },
      select,
    });
    if (!project) throw new NotFoundException();
    return present(project);
  }

  async delete(ownerId: string, id: string): Promise<void> {
    const monitorIds = await this.db.$transaction(async (tx) => {
      const projects = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM projects.projects WHERE id = ${id}::uuid AND owner_id = ${ownerId}::uuid FOR UPDATE
      `;
      if (!projects.length) throw new NotFoundException();
      const monitors = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM projects.monitors WHERE project_id = ${id}::uuid FOR UPDATE
      `;
      await tx.project.delete({ where: { id } });
      return monitors.map((monitor) => monitor.id);
    });
    for (const monitorId of monitorIds) {
      await this.events.publish({
        ...eventEnvelope(),
        type: EVENT_NAMES.MONITOR_DELETED,
        payload: { ownerId, projectId: id, monitorId },
      });
    }
  }
}
