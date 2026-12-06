import { HttpException, Inject, NotFoundException } from '@nestjs/common';
import {
  CreateMonitorRequestSchema,
  MonitorSchema,
  type CreateMonitorRequest,
  type CursorPage,
  type Monitor,
  type MonitorListQuery,
  type UpdateMonitorRequest,
} from '@veylance/contracts';
import type { Prisma, PrismaClient } from '@veylance/db';
import { cursorPage, decodeCursor } from '../../common/cursor-pagination.js';
import { ValidationException } from '../../common/zod-validation.pipe.js';
import { PROJECTS_DB } from './projects.service.js';

export const MONITOR_LIMIT = Symbol('MONITOR_LIMIT');

function present(row: {
  id: string;
  projectId: string;
  name: string;
  url: string;
  method: string;
  intervalSeconds: number;
  timeoutSeconds: number;
  expectedStatusCodes: number[];
  headers: Prisma.JsonValue;
  body: string | null;
  keyword: string | null;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}): Monitor {
  return MonitorSchema.parse({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export class MonitorsService {
  constructor(
    @Inject(PROJECTS_DB) private readonly db: PrismaClient,
    @Inject(MONITOR_LIMIT) private readonly limit: number,
  ) {}

  async create(
    ownerId: string,
    projectId: string,
    input: CreateMonitorRequest,
  ): Promise<Monitor> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ownerId}, 0))`;
      const project = await tx.project.findFirst({
        where: { id: projectId, ownerId },
        select: { id: true },
      });
      if (!project) throw new NotFoundException();
      const count = await tx.monitor.count({ where: { project: { ownerId } } });
      if (count >= this.limit) {
        throw new HttpException(
          { code: 'MONITOR_LIMIT_EXCEEDED', message: 'Monitor limit exceeded' },
          409,
        );
      }
      return present(
        await tx.monitor.create({ data: { ...input, projectId } }),
      );
    });
  }

  async list(
    ownerId: string,
    projectId: string,
    query: MonitorListQuery,
  ): Promise<CursorPage<Monitor>> {
    const project = await this.db.project.findFirst({
      where: { id: projectId, ownerId },
      select: { id: true },
    });
    if (!project) throw new NotFoundException();
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
    const rows = await this.db.monitor.findMany({
      where: {
        projectId,
        project: { ownerId },
        ...(query.status && { enabled: query.status === 'active' }),
        ...(cursor && {
          OR: [
            { createdAt: { gt: cursor.createdAt } },
            { createdAt: cursor.createdAt, id: { gt: cursor.id } },
          ],
        }),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    const page = cursorPage(rows, query.limit);
    return { items: page.items.map(present), nextCursor: page.nextCursor };
  }

  async get(ownerId: string, id: string): Promise<Monitor> {
    const row = await this.db.monitor.findFirst({
      where: { id, project: { ownerId } },
    });
    if (!row) throw new NotFoundException();
    return present(row);
  }

  async update(
    ownerId: string,
    id: string,
    input: UpdateMonitorRequest,
  ): Promise<Monitor> {
    return this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT m.id FROM projects.monitors m
        JOIN projects.projects p ON p.id = m.project_id
        WHERE m.id = ${id}::uuid AND p.owner_id = ${ownerId}::uuid FOR UPDATE OF m
      `;
      if (!locked.length) throw new NotFoundException();
      const row = await tx.monitor.findFirstOrThrow({
        where: { id, project: { ownerId } },
      });
      const data = CreateMonitorRequestSchema.safeParse({
        name: row.name,
        url: row.url,
        method: row.method,
        intervalSeconds: row.intervalSeconds,
        timeoutSeconds: row.timeoutSeconds,
        expectedStatusCodes: row.expectedStatusCodes,
        headers: row.headers,
        body: row.body,
        keyword: row.keyword,
        ...input,
      });
      if (!data.success) {
        throw new ValidationException(
          data.error.issues.map((issue) => ({
            path: issue.path.map(String).join('.'),
            message: issue.message,
          })),
        );
      }
      const [updated] = await tx.monitor.updateManyAndReturn({
        where: { id, project: { ownerId } },
        data: data.data,
      });
      if (!updated) throw new NotFoundException();
      return present(updated);
    });
  }

  async setEnabled(
    ownerId: string,
    id: string,
    enabled: boolean,
  ): Promise<Monitor> {
    const [row] = await this.db.monitor.updateManyAndReturn({
      where: { id, project: { ownerId }, enabled: !enabled },
      data: { enabled },
    });
    if (row) return present(row);
    return this.get(ownerId, id);
  }

  async delete(ownerId: string, id: string): Promise<void> {
    const result = await this.db.monitor.deleteMany({
      where: { id, project: { ownerId } },
    });
    if (!result.count) throw new NotFoundException();
  }
}
