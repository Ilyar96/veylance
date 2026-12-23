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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiParam,
  ApiResponse,
  ApiTags,
  type SchemaObject,
} from '@nestjs/swagger';
import {
  EmailChannelSchema,
  EmailSettingsSchema,
  ErrorResponseSchema,
  NotificationChannelSchema,
  SetChannelEnabledSchema,
  TelegramAvailabilitySchema,
  TelegramLinkSchema,
  TelegramLinkStatusSchema,
} from '@veylance/contracts';
import { z } from 'zod';
import { AccessTokenGuard, CurrentUser } from '../../common/access-token.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { ChannelsService } from './channels.service.js';

class CreateEmailDto implements z.infer<typeof EmailSettingsSchema> {
  static readonly schema = EmailSettingsSchema;
  declare email: string;
}
class SetEnabledDto implements z.infer<typeof SetChannelEnabledSchema> {
  static readonly schema = SetChannelEnabledSchema;
  declare enabled: boolean;
}

function openApiObject(schema: z.ZodType): SchemaObject {
  return z.toJSONSchema(schema, { target: 'openapi-3.0' }) as SchemaObject;
}

@ApiTags('notifications')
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
  description: 'Project or channel not found',
  schema: openApiObject(ErrorResponseSchema),
})
@UseGuards(AccessTokenGuard)
@Controller()
export class ChannelsController {
  constructor(
    @Inject(ChannelsService) private readonly channels: ChannelsService,
  ) {}

  @Get('channels/telegram/availability')
  @ApiResponse({
    status: 200,
    schema: openApiObject(TelegramAvailabilitySchema),
  })
  telegramAvailability() {
    return this.channels.telegramAvailability();
  }

  @Get('projects/:projectId/channels')
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiResponse({
    status: 200,
    schema: openApiObject(z.array(NotificationChannelSchema)),
  })
  list(
    @CurrentUser() owner: string,
    @Param('projectId', ParseUUIDPipe) project: string,
  ) {
    return this.channels.list(owner, project);
  }

  @Post('projects/:projectId/channels')
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiBody({ schema: openApiObject(CreateEmailDto.schema) })
  @ApiResponse({ status: 201, schema: openApiObject(EmailChannelSchema) })
  create(
    @CurrentUser() owner: string,
    @Param('projectId', ParseUUIDPipe) project: string,
    @Body(new ZodValidationPipe(CreateEmailDto.schema)) body: CreateEmailDto,
  ) {
    return this.channels.create(owner, project, body.email);
  }

  @Post('projects/:projectId/channels/telegram/link')
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiResponse({ status: 201, schema: openApiObject(TelegramLinkSchema) })
  @ApiResponse({
    status: 503,
    description: 'Telegram is not configured',
    schema: openApiObject(ErrorResponseSchema),
  })
  createTelegramLink(
    @CurrentUser() owner: string,
    @Param('projectId', ParseUUIDPipe) project: string,
  ) {
    return this.channels.createTelegramLink(owner, project);
  }

  @Get('projects/:projectId/channels/telegram/link/:id')
  @ApiParam({ name: 'projectId', format: 'uuid' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, schema: openApiObject(TelegramLinkStatusSchema) })
  telegramLinkStatus(
    @CurrentUser() owner: string,
    @Param('projectId', ParseUUIDPipe) project: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.channels.telegramLinkStatus(owner, project, id);
  }

  @Patch('channels/:id')
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ schema: openApiObject(SetEnabledDto.schema) })
  @ApiResponse({
    status: 200,
    schema: openApiObject(NotificationChannelSchema),
  })
  update(
    @CurrentUser() owner: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(SetEnabledDto.schema)) body: SetEnabledDto,
  ) {
    return this.channels.setEnabled(owner, id, body.enabled);
  }

  @Delete('channels/:id')
  @HttpCode(204)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 204, description: 'Channel deleted' })
  remove(@CurrentUser() owner: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.channels.remove(owner, id);
  }

  @Post('channels/:id/test')
  @HttpCode(202)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 202, description: 'Test queued' })
  test(@CurrentUser() owner: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.channels.test(owner, id);
  }
}
