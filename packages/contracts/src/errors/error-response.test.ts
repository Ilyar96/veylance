import { describe, expect, it } from 'vitest';
import { ErrorResponseSchema } from './error-response.js';

describe('ErrorResponseSchema', () => {
  it('принимает ошибку без details', () => {
    const result = ErrorResponseSchema.safeParse({
      code: 'NOT_FOUND',
      message: 'Монитор не найден',
      correlationId: 'req-1',
    });

    expect(result.success).toBe(true);
  });

  it('принимает ошибку валидации со списком полей', () => {
    const result = ErrorResponseSchema.parse({
      code: 'VALIDATION_FAILED',
      message: 'Некорректные данные',
      details: [{ path: 'url', message: 'Ожидается URL' }],
      correlationId: 'req-2',
    });

    expect(result.details).toEqual([{ path: 'url', message: 'Ожидается URL' }]);
  });

  it('отклоняет ошибку без correlationId', () => {
    const result = ErrorResponseSchema.safeParse({
      code: 'NOT_FOUND',
      message: 'Монитор не найден',
    });

    expect(result.success).toBe(false);
  });

  it('отклоняет пустые code и message', () => {
    const result = ErrorResponseSchema.safeParse({
      code: '',
      message: '',
      correlationId: 'req-3',
    });

    expect(result.success).toBe(false);
  });

  it('отклоняет details без message', () => {
    const result = ErrorResponseSchema.safeParse({
      code: 'VALIDATION_FAILED',
      message: 'Некорректные данные',
      details: [{ path: 'url' }],
      correlationId: 'req-4',
    });

    expect(result.success).toBe(false);
  });
});
