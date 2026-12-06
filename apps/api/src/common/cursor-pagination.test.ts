import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { CursorPage } from '@veylance/contracts';
import { describe, expect, it } from 'vitest';
import {
  cursorPage,
  decodeCursor,
  type CursorItem,
} from './cursor-pagination.js';

describe('cursor pagination', () => {
  it('walks 50 rows with equal timestamps without duplicates or omissions', () => {
    const rows = Array.from({ length: 50 }, (_, index) => ({
      id: randomUUID(),
      createdAt: new Date(
        index < 40 ? '2026-01-01T00:00:00.000Z' : '2026-01-02T00:00:00.000Z',
      ),
    })).sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    );
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const after: CursorItem | null = cursor ? decodeCursor(cursor) : null;
      const filtered: CursorItem[] = after
        ? rows.filter(
            (row) =>
              row.createdAt > after.createdAt ||
              (row.createdAt.getTime() === after.createdAt.getTime() &&
                row.id > after.id),
          )
        : rows;
      const page: CursorPage<CursorItem> = cursorPage(
        filtered.slice(0, 21),
        20,
      );
      seen.push(...page.items.map((row) => row.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(rows.map((row) => row.id));
  });

  it.each([
    '!',
    'abc',
    Buffer.from('{"id":"bad","createdAt":"2026-01-01T00:00:00.000Z"}').toString(
      'base64url',
    ),
  ])('rejects malformed cursor %s', (cursor) =>
    expect(() => decodeCursor(cursor)).toThrow(BadRequestException),
  );
});
