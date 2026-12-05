import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createCursorPageSchema,
  CursorPaginationQuerySchema,
  DEFAULT_PAGE_LIMIT,
} from './cursor-pagination.js';

describe('CursorPaginationQuerySchema', () => {
  it('подставляет limit по умолчанию', () => {
    expect(CursorPaginationQuerySchema.parse({})).toEqual({
      limit: DEFAULT_PAGE_LIMIT,
    });
  });

  it('приводит limit из строки query string', () => {
    expect(CursorPaginationQuerySchema.parse({ limit: '50' }).limit).toBe(50);
  });

  it('сохраняет cursor', () => {
    expect(CursorPaginationQuerySchema.parse({ cursor: 'abc' }).cursor).toBe(
      'abc',
    );
  });

  it.each([0, 101, -1, 1.5, 'abc'])('отклоняет limit %s', (limit) => {
    expect(CursorPaginationQuerySchema.safeParse({ limit }).success).toBe(
      false,
    );
  });

  it('отклоняет пустой cursor', () => {
    expect(CursorPaginationQuerySchema.safeParse({ cursor: '' }).success).toBe(
      false,
    );
  });
});

describe('createCursorPageSchema', () => {
  const PageSchema = createCursorPageSchema(z.object({ id: z.string() }));

  it('принимает страницу с курсором следующей страницы', () => {
    const result = PageSchema.parse({
      items: [{ id: 'a' }],
      nextCursor: 'next',
    });

    expect(result.items).toHaveLength(1);
    expect(result.nextCursor).toBe('next');
  });

  it('принимает последнюю страницу с nextCursor null', () => {
    expect(PageSchema.parse({ items: [], nextCursor: null }).nextCursor).toBe(
      null,
    );
  });

  it('отклоняет страницу без nextCursor', () => {
    expect(PageSchema.safeParse({ items: [] }).success).toBe(false);
  });

  it('проверяет элементы по схеме', () => {
    expect(
      PageSchema.safeParse({ items: [{ id: 1 }], nextCursor: null }).success,
    ).toBe(false);
  });
});
