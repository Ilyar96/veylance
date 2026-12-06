import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { ErrorResponse } from '@veylance/contracts';
import { Prisma } from '@veylance/db';
import { correlationId, type createLogger } from '@veylance/observability';
import { randomUUID } from 'node:crypto';
import { STATUS_CODES, type ServerResponse } from 'node:http';
import { ValidationException } from './zod-validation.pipe.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: ReturnType<typeof createLogger>) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<ServerResponse>();
    let status = 500;
    const body: ErrorResponse = {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
      correlationId: correlationId() ?? randomUUID(),
    };

    if (exception instanceof ValidationException) {
      status = 400;
      body.code = 'VALIDATION_FAILED';
      body.message = 'Invalid request';
      body.details = exception.details;
    } else if (
      exception instanceof Prisma.PrismaClientKnownRequestError &&
      exception.code === 'P2002'
    ) {
      status = 409;
      body.code = 'CONFLICT';
      body.message = 'Resource already exists';
    } else if (
      exception instanceof Error &&
      'type' in exception &&
      (exception.type === 'entity.too.large' ||
        exception.type === 'entity.parse.failed')
    ) {
      status = exception.type === 'entity.too.large' ? 413 : 400;
      body.code = `HTTP_${status}`;
      body.message = STATUS_CODES[status] ?? 'HTTP error';
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      body.code = `HTTP_${status}`;
      const payload = exception.getResponse();
      if (
        status === 409 &&
        typeof payload === 'object' &&
        payload !== null &&
        'code' in payload &&
        payload.code === 'MONITOR_LIMIT_EXCEEDED'
      )
        body.code = 'MONITOR_LIMIT_EXCEEDED';
      const message =
        typeof payload === 'string'
          ? payload
          : typeof payload === 'object' &&
              payload !== null &&
              'message' in payload
            ? payload.message
            : undefined;
      body.message =
        status >= 500
          ? 'Internal server error'
          : typeof message === 'string' && message
            ? message
            : (STATUS_CODES[status] ?? 'HTTP error');
      if (status >= 500)
        this.logger.error({ err: exception }, 'HTTP exception');
    } else if (
      exception instanceof Prisma.PrismaClientKnownRequestError ||
      exception instanceof Prisma.PrismaClientUnknownRequestError ||
      exception instanceof Prisma.PrismaClientValidationError ||
      exception instanceof Prisma.PrismaClientInitializationError ||
      exception instanceof Prisma.PrismaClientRustPanicError
    ) {
      this.logger.error(
        {
          errorType: exception.name,
          ...(exception instanceof Prisma.PrismaClientKnownRequestError && {
            code: exception.code,
          }),
        },
        'Database error',
      );
    } else {
      this.logger.error({ err: exception }, 'Unhandled exception');
    }
    response.statusCode = status;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify(body));
  }
}
