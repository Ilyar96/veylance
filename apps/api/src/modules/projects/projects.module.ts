import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
  type SchemaObject,
} from '@nestjs/swagger';
import {
  CreateProjectRequestSchema,
  CursorPaginationQuerySchema,
  ErrorResponseSchema,
  ProjectSchema,
  UpdateProjectRequestSchema,
  createCursorPageSchema,
  type CreateProjectRequest,
  type CursorPaginationQuery,
  type UpdateProjectRequest,
} from '@veylance/contracts';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import { z } from 'zod';
import { AccessTokenGuard, CurrentUser } from '../../common/access-token.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import type { Env } from '../../config/env.js';
import { PROJECTS_DB, ProjectsService } from './projects.service.js';
import { MonitorsController } from './monitors.controller.js';
import { MONITOR_LIMIT, MonitorsService } from './monitors.service.js';

class CreateProjectDto implements CreateProjectRequest {
  static readonly schema = CreateProjectRequestSchema;
  declare name: string;
}
class UpdateProjectDto implements UpdateProjectRequest {
  static readonly schema = UpdateProjectRequestSchema;
  declare name: string;
}
class PaginationDto implements CursorPaginationQuery {
  static readonly schema = CursorPaginationQuerySchema;
  declare cursor?: string;
  declare limit: number;
}

function openApiObject(
  schema: z.ZodType,
  io: 'input' | 'output' = 'output',
): SchemaObject {
  return z.toJSONSchema(schema, { target: 'openapi-3.0', io }) as SchemaObject;
}

@ApiTags('projects')
@ApiBearerAuth()
@ApiResponse({
  status: 400,
  description: 'Invalid request',
  schema: openApiObject(ErrorResponseSchema),
})
@ApiResponse({
  status: 401,
  description: 'Invalid access token',
  schema: openApiObject(ErrorResponseSchema),
})
@UseGuards(AccessTokenGuard)
@Controller('projects')
export class ProjectsController {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  @Post()
  @ApiBody({ schema: openApiObject(CreateProjectRequestSchema, 'input') })
  @ApiResponse({
    status: 201,
    description: 'Created project',
    schema: openApiObject(ProjectSchema),
  })
  create(
    @CurrentUser() userId: string,
    @Body(new ZodValidationPipe(CreateProjectDto.schema))
    input: CreateProjectDto,
  ) {
    return this.projects.create(userId, input);
  }

  @Get()
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  @ApiResponse({
    status: 200,
    description: 'Projects',
    schema: openApiObject(createCursorPageSchema(ProjectSchema)),
  })
  list(
    @CurrentUser() userId: string,
    @Query(new ZodValidationPipe(PaginationDto.schema)) query: PaginationDto,
  ) {
    return this.projects.list(userId, query);
  }

  @Get(':id')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Project',
    schema: openApiObject(ProjectSchema),
  })
  @ApiResponse({
    status: 404,
    description: 'Project not found',
    schema: openApiObject(ErrorResponseSchema),
  })
  get(@CurrentUser() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.get(userId, id);
  }

  @Patch(':id')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ schema: openApiObject(UpdateProjectRequestSchema, 'input') })
  @ApiResponse({
    status: 200,
    description: 'Updated project',
    schema: openApiObject(ProjectSchema),
  })
  @ApiResponse({
    status: 404,
    description: 'Project not found',
    schema: openApiObject(ErrorResponseSchema),
  })
  update(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateProjectDto.schema))
    input: UpdateProjectDto,
  ) {
    return this.projects.update(userId, id, input);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 204, description: 'Project deleted' })
  @ApiResponse({
    status: 404,
    description: 'Project not found',
    schema: openApiObject(ErrorResponseSchema),
  })
  delete(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.projects.delete(userId, id);
  }
}

class DatabaseCleanup implements OnModuleDestroy {
  constructor(@Inject(PROJECTS_DB) private readonly db: PrismaClient) {}
  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}

@Module({})
export class ProjectsModule {
  static configure(env: Env): DynamicModule {
    return {
      module: ProjectsModule,
      controllers: [ProjectsController, MonitorsController],
      providers: [
        {
          provide: PROJECTS_DB,
          useValue: createPrismaClient({ connectionString: env.DATABASE_URL }),
        },
        ProjectsService,
        MonitorsService,
        { provide: MONITOR_LIMIT, useValue: env.MONITOR_LIMIT_PER_USER },
        DatabaseCleanup,
      ],
    };
  }
}
