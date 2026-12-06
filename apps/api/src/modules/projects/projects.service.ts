import { Inject, NotFoundException } from '@nestjs/common';
import type {
  CursorPage,
  CursorPaginationQuery,
  Project,
  CreateProjectRequest,
  UpdateProjectRequest,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { cursorPage, decodeCursor } from '../../common/cursor-pagination.js';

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
  constructor(@Inject(PROJECTS_DB) private readonly db: PrismaClient) {}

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
    const result = await this.db.project.deleteMany({ where: { ownerId, id } });
    if (!result.count) throw new NotFoundException();
  }
}
