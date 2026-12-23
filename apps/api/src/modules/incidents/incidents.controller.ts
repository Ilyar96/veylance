import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
  type SchemaObject,
} from '@nestjs/swagger';
import {
  ErrorResponseSchema,
  IncidentListQuerySchema,
  IncidentSchema,
  IncidentTimelineEventSchema,
  createCursorPageSchema,
  type IncidentListQuery,
} from '@veylance/contracts';
import { z } from 'zod';
import { AccessTokenGuard, CurrentUser } from '../../common/access-token.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { IncidentsService } from './incidents.service.js';

class IncidentListDto implements IncidentListQuery {
  static readonly schema = IncidentListQuerySchema;
  declare cursor?: string;
  declare limit: number;
  declare status?: 'open' | 'closed';
  declare monitorId?: string;
}

function openApiObject(schema: z.ZodType): SchemaObject {
  return z.toJSONSchema(schema, { target: 'openapi-3.0' }) as SchemaObject;
}

@ApiTags('incidents')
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
  description: 'Incident or project not found',
  schema: openApiObject(ErrorResponseSchema),
})
@UseGuards(AccessTokenGuard)
@Controller()
export class IncidentsController {
  constructor(
    @Inject(IncidentsService) private readonly incidents: IncidentsService,
  ) {}

  @Get('projects/:projectId/incidents')
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  @ApiQuery({ name: 'status', required: false, enum: ['open', 'closed'] })
  @ApiQuery({
    name: 'monitorId',
    required: false,
    type: String,
    format: 'uuid',
  })
  @ApiResponse({
    status: 200,
    description: 'Incidents, newest first',
    schema: openApiObject(createCursorPageSchema(IncidentSchema)),
  })
  list(
    @CurrentUser() userId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query(new ZodValidationPipe(IncidentListDto.schema))
    query: IncidentListDto,
  ) {
    return this.incidents.list(userId, projectId, query);
  }

  @Get('incidents/:id')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Incident',
    schema: openApiObject(IncidentSchema),
  })
  get(@CurrentUser() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.incidents.get(userId, id);
  }

  @Get('incidents/:id/events')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Incident timeline',
    schema: openApiObject(z.array(IncidentTimelineEventSchema)),
  })
  events(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.incidents.events(userId, id);
  }

  @Post('incidents/:id/acknowledge')
  @HttpCode(200)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Acknowledged incident',
    schema: openApiObject(IncidentSchema),
  })
  acknowledge(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.incidents.acknowledge(userId, id);
  }
}
