import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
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
  CheckHistoryItemSchema,
  CursorPaginationQuerySchema,
  ErrorResponseSchema,
  CurrentMonitorStatusSchema,
  MonitorStatsQuerySchema,
  MonitorStatsSchema,
  SslCertificateSummarySchema,
  createCursorPageSchema,
  type CursorPaginationQuery,
  type MonitorStatsQuery,
} from '@veylance/contracts';
import { z } from 'zod';
import { AccessTokenGuard, CurrentUser } from '../../common/access-token.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { MonitoringReadService } from './monitoring-read.service.js';

class PaginationDto implements CursorPaginationQuery {
  static readonly schema = CursorPaginationQuerySchema;
  declare cursor?: string;
  declare limit: number;
}

class StatsDto implements MonitorStatsQuery {
  static readonly schema = MonitorStatsQuerySchema;
  declare range: MonitorStatsQuery['range'];
}

function openApiObject(schema: z.ZodType): SchemaObject {
  return z.toJSONSchema(schema, { target: 'openapi-3.0' }) as SchemaObject;
}

@ApiTags('monitoring')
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
export class MonitoringReadController {
  constructor(
    @Inject(MonitoringReadService)
    private readonly monitoring: MonitoringReadService,
  ) {}

  @Get('projects/:projectId/monitor-statuses')
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Confirmed monitor statuses',
    schema: openApiObject(z.array(CurrentMonitorStatusSchema)),
  })
  statuses(
    @CurrentUser() userId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.monitoring.statuses(userId, projectId);
  }

  @Get('projects/:projectId/ssl-certificates')
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Latest SSL certificate checks for the project',
    schema: openApiObject(z.array(SslCertificateSummarySchema)),
  })
  certificates(
    @CurrentUser() userId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.monitoring.certificates(userId, projectId);
  }

  @Get('monitors/:id/checks')
  @ApiParam({ name: 'id', format: 'uuid' })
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
    description: 'Check history, newest first',
    schema: openApiObject(createCursorPageSchema(CheckHistoryItemSchema)),
  })
  history(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(PaginationDto.schema)) query: PaginationDto,
  ) {
    return this.monitoring.history(userId, id, query);
  }

  @Get('monitors/:id/stats')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiQuery({ name: 'range', enum: ['24h', '7d', '30d'], required: false })
  @ApiResponse({
    status: 200,
    description: 'Hourly monitor statistics',
    schema: openApiObject(MonitorStatsSchema),
  })
  stats(
    @CurrentUser() userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(StatsDto.schema)) query: StatsDto,
  ) {
    return this.monitoring.stats(userId, id, query.range);
  }
}
