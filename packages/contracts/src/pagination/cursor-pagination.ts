import { z } from 'zod';

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

/** Параметры запроса курсорной пагинации. `limit` принимает и строку из query string. */
export const CursorPaginationQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_LIMIT)
    .default(DEFAULT_PAGE_LIMIT),
});

export type CursorPaginationQueryInput = z.input<
  typeof CursorPaginationQuerySchema
>;
export type CursorPaginationQuery = z.output<
  typeof CursorPaginationQuerySchema
>;

/** Страница результатов: элементы и курсор следующей страницы либо `null`, если её нет. */
export function createCursorPageSchema<TItem extends z.ZodType>(
  itemSchema: TItem,
) {
  return z.object({
    items: z.array(itemSchema),
    nextCursor: z.string().min(1).nullable(),
  });
}

export interface CursorPage<TItem> {
  items: TItem[];
  nextCursor: string | null;
}
