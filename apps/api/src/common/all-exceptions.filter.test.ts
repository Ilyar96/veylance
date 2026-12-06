import { BadRequestException, type ArgumentsHost } from '@nestjs/common';
import { Prisma } from '@veylance/db';
import { createLogger, withCorrelationId } from '@veylance/observability';
import { describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter } from './all-exceptions.filter.js';
import { ValidationException } from './zod-validation.pipe.js';

function run(exception: unknown) {
  const response = { statusCode: 0, setHeader: vi.fn(), end: vi.fn() };
  const host = {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
  const logger = createLogger('silent');
  const log = vi.spyOn(logger, 'error');
  withCorrelationId('request-id', () =>
    new AllExceptionsFilter(logger).catch(exception, host),
  );
  const payload: unknown = JSON.parse(String(response.end.mock.calls[0]?.[0]));
  return { status: response.statusCode, payload, log };
}

describe('AllExceptionsFilter', () => {
  it('returns field details for validation failures', () => {
    const result = run(
      new ValidationException([{ path: 'email', message: 'Invalid' }]),
    );
    expect(result.status).toBe(400);
    expect(result.payload).toEqual({
      code: 'VALIDATION_FAILED',
      message: 'Invalid request',
      details: [{ path: 'email', message: 'Invalid' }],
      correlationId: 'request-id',
    });
  });

  it('handles Nest HTTP exceptions', () => {
    const result = run(new BadRequestException('Bad input'));
    expect(result.status).toBe(400);
    expect(result.payload).toEqual({
      code: 'HTTP_400',
      message: 'Bad input',
      correlationId: 'request-id',
    });
  });

  it('maps Prisma uniqueness errors to conflict', () => {
    const result = run(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: '7',
      }),
    );
    expect(result.status).toBe(409);
    expect(result.payload).toEqual({
      code: 'CONFLICT',
      message: 'Resource already exists',
      correlationId: 'request-id',
    });
  });

  it('logs unknown errors without exposing them', () => {
    const error = new Error('sensitive internals');
    const result = run(error);
    expect(result.status).toBe(500);
    expect(result.payload).toEqual({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
      correlationId: 'request-id',
    });

    expect(result.log).toHaveBeenCalledWith(
      { err: error },
      'Unhandled exception',
    );
  });
  it('does not log query parameters from Prisma errors', () => {
    const result = run(
      new Prisma.PrismaClientValidationError('authorization: private-token', {
        clientVersion: '7',
      }),
    );
    expect(result.status).toBe(500);
    expect(result.log).toHaveBeenCalledWith(
      { errorType: 'PrismaClientValidationError' },
      'Database error',
    );
    expect(JSON.stringify(result.log.mock.calls)).not.toContain(
      'private-token',
    );
  });
});
