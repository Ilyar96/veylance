import {
  CursorPaginationQuerySchema,
  RegisterRequestSchema,
} from '@veylance/contracts';
import { describe, expect, it } from 'vitest';
import {
  ValidationException,
  ZodValidationPipe,
} from './zod-validation.pipe.js';

class RegisterDto {
  static schema = RegisterRequestSchema;
}

describe('ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe();
  const metadata = { type: 'body' as const, metatype: RegisterDto };

  it('normalizes email and strips unknown fields', () => {
    expect(
      pipe.transform(
        {
          email: '  Test@Example.COM ',
          password: 'long password',
          admin: true,
        },
        metadata,
      ),
    ).toEqual({ email: 'test@example.com', password: 'long password' });
  });

  it('reports the invalid field', () => {
    try {
      pipe.transform({ email: 'invalid', password: 'long password' }, metadata);
      throw new Error('Expected validation failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationException);
      expect((error as ValidationException).details).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: 'email' })]),
      );
    }
  });

  it('validates and coerces explicitly bound schemas without reflected metadata', () => {
    const explicit = new ZodValidationPipe(CursorPaginationQuerySchema);
    const query = { type: 'query' as const, metatype: undefined };
    expect(explicit.transform({ limit: '100' }, query)).toEqual({ limit: 100 });
    expect(explicit.transform({}, query)).toEqual({ limit: 20 });
    expect(() => explicit.transform({ limit: '0' }, query)).toThrow(
      ValidationException,
    );
  });
});
