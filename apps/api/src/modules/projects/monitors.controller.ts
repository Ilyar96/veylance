import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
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
  CreateMonitorRequestSchema,
  ErrorResponseSchema,
  MonitorListQuerySchema,
  MonitorSchema,
  UpdateMonitorRequestSchema,
  createCursorPageSchema,
  type CreateMonitorRequest,
  type MonitorListQuery,
  type UpdateMonitorRequest,
} from '@veylance/contracts';
import { z } from 'zod';
import { AccessTokenGuard, CurrentUser } from '../../common/access-token.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { MonitorsService } from './monitors.service.js';

class CreateMonitorDto implements CreateMonitorRequest {
  static readonly schema = CreateMonitorRequestSchema;
  declare name: string;
  declare url: string;
  declare method: CreateMonitorRequest['method'];
  declare intervalSeconds: number;
  declare timeoutSeconds: number;
  declare expectedStatusCodes: number[];
  declare headers: Record<string, string>;
  declare body: string | null;
  declare keyword: string | null;
}
class UpdateMonitorDto implements UpdateMonitorRequest {
  static readonly schema = UpdateMonitorRequestSchema;
}
class MonitorListDto implements MonitorListQuery {
  static readonly schema = MonitorListQuerySchema;
  declare cursor?: string;
  declare limit: number;
  declare status?: MonitorListQuery['status'];
}
function openApiObject(
  schema: z.ZodType,
  io: 'input' | 'output' = 'output',
): SchemaObject {
  return z.toJSONSchema(schema, { target: 'openapi-3.0', io }) as SchemaObject;
}

@ApiTags('monitors')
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
@ApiResponse({
  status: 404,
  description: 'Project or monitor not found',
  schema: openApiObject(ErrorResponseSchema),
})
@UseGuards(AccessTokenGuard)
@Controller()
export class MonitorsController {
  constructor(
    @Inject(MonitorsService) private readonly monitors: MonitorsService,
  ) {}

  @Post('projects/:projectId/monitors')
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiBody({ schema: openApiObject(CreateMonitorRequestSchema, 'input') })
  @ApiResponse({
    status: 201,
    description: 'Created monitor',
    schema: openApiObject(MonitorSchema),
  })
  @ApiResponse({
    status: 409,
    description: 'Monitor limit exceeded',
    schema: openApiObject(ErrorResponseSchema),
  })
  create(
    @CurrentUser() userId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodValidationPipe(CreateMonitorDto.schema))
    input: CreateMonitorDto,
  ) {
    return this.monitors.create(userId, projectId, input);
  }

  @Get('projects/:projectId/monitors')
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  @ApiQuery({ name: 'status', required: false, enum: ['active', 'paused'] })
  @ApiResponse({
    status: 200,
    description: 'Monitors',
    schema: openApiObject(createCursorPageSchema(MonitorSchema)),
  })
  list(
    @CurrentUser() userId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query(new ZodValidationPipe(MonitorListDto.schema)) query: MonitorListDto,
  ) {
    return this.monitors.list(userId, projectId, query);
  }

  @Get('monitors/:id')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Monitor',
    schema: openApiObject(MonitorSchema),
  })
  get(@CurrentUser() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.monitors.get(userId, id);
  }

  @Patch('monitors/:id')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ schema: openApiObject(UpdateMonitorRequestSchema, 'input') })
  @ApiResponse({
    status: 200,
    description: 'Updated monitor',
    schema: openApiObject(MonitorSchema),
  })
  update(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateMonitorDto.schema))
    input: UpdateMonitorDto,
  ) {
    return this.monitors.update(userId, id, input);
  }

  @Delete('monitors/:id')
  @HttpCode(204)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 204, description: 'Monitor deleted' })
  delete(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.monitors.delete(userId, id);
  }

  @Post('monitors/:id/pause')
  @HttpCode(200)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Paused monitor',
    schema: openApiObject(MonitorSchema),
  })
  pause(@CurrentUser() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.monitors.setEnabled(userId, id, false);
  }

  @Post('monitors/:id/resume')
  @HttpCode(200)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Resumed monitor',
    schema: openApiObject(MonitorSchema),
  })
  resume(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.monitors.setEnabled(userId, id, true);
  }
}
