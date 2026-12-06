import { BadRequestException } from '@nestjs/common';
import { IdSchema, type CursorPage } from '@veylance/contracts';
import { z } from 'zod';

const cursorSchema = z
  .object({
    createdAt: z.iso.datetime({ precision: 3 }),
    id: IdSchema,
  })
  .strict();

export interface CursorItem {
  createdAt: Date;
  id: string;
}

export function decodeCursor(cursor: string): CursorItem {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor) || cursor.length > 512) {
    throw new BadRequestException('Invalid cursor');
  }
  const buffer = Buffer.from(cursor, 'base64url');
  if (buffer.toString('base64url') !== cursor) {
    throw new BadRequestException('Invalid cursor');
  }
  let value: unknown;
  try {
    value = JSON.parse(buffer.toString('utf8'));
  } catch {
    throw new BadRequestException('Invalid cursor');
  }
  const result = cursorSchema.safeParse(value);
  if (!result.success) throw new BadRequestException('Invalid cursor');
  const createdAt = new Date(result.data.createdAt);
  if (
    Number.isNaN(createdAt.getTime()) ||
    createdAt.toISOString() !== result.data.createdAt
  ) {
    throw new BadRequestException('Invalid cursor');
  }
  return { createdAt, id: result.data.id };
}

export function cursorPage<T extends CursorItem>(
  rows: T[],
  limit: number,
): CursorPage<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const nextCursor =
    rows.length > limit && last
      ? Buffer.from(
          JSON.stringify({
            createdAt: last.createdAt.toISOString(),
            id: last.id,
          }),
        ).toString('base64url')
      : null;
  return { items, nextCursor };
}
