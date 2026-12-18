import { BadRequestException, Inject, NotFoundException } from '@nestjs/common';
import {
  CheckHistoryItemSchema,
  CurrentMonitorStatusSchema,
  type CheckHistoryItem,
  type CursorPage,
  type CursorPaginationQuery,
  type CurrentMonitorStatus,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { cursorPage, decodeCursor } from '../../common/cursor-pagination.js';
import { MONITORING_DB } from './scheduler.service.js';

interface StatusRow {
  monitorId: string | null;
  resultMonitorId: string | null;
  status: string | null;
  reason: string | null;
  checkedAt: Date | null;
  duration: number | null;
}

interface HistoryRow {
  monitorId: string | null;
  checkedAt: Date | null;
  status: string | null;
  reason: string | null;
  statusCode: number | null;
  dnsMs: number | null;
  tcpMs: number | null;
  tlsMs: number | null;
  ttfbMs: number | null;
  totalMs: number | null;
  error: string | null;
  isRecheck: boolean | null;
}

export class MonitoringReadService {
  constructor(@Inject(MONITORING_DB) private readonly db: PrismaClient) {}

  async statuses(
    ownerId: string,
    projectId: string,
  ): Promise<CurrentMonitorStatus[]> {
    const rows = await this.db.$queryRaw<StatusRow[]>`
      SELECT s.monitor_id AS "monitorId", r.monitor_id AS "resultMonitorId", s.status, r.reason,
             s.checked_at AS "checkedAt", s.duration
      FROM monitoring.project_ownership p
      LEFT JOIN monitoring.monitor_ownership m ON m.project_id = p.project_id
      LEFT JOIN monitoring.monitor_state s ON s.monitor_id = m.monitor_id
      LEFT JOIN monitoring.check_results r
        ON r.monitor_id = s.monitor_id AND r.checked_at = s.checked_at
      WHERE p.project_id = ${projectId}::uuid AND p.owner_id = ${ownerId}::uuid
      ORDER BY s.monitor_id
    `;
    if (!rows.length) throw new NotFoundException();
    return rows
      .filter((row) => row.monitorId !== null)
      .map((row) => {
        if (!row.resultMonitorId)
          throw new Error('Missing confirmed check result');
        return CurrentMonitorStatusSchema.parse({
          ...row,
          checkedAt: row.checkedAt?.toISOString(),
        });
      });
  }

  async history(
    ownerId: string,
    monitorId: string,
    query: CursorPaginationQuery,
  ): Promise<CursorPage<CheckHistoryItem>> {
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
    if (cursor && cursor.id !== monitorId)
      throw new BadRequestException('Invalid cursor');
    const before = cursor?.createdAt ?? null;
    const rows = await this.db.$queryRaw<HistoryRow[]>`
      SELECT r.monitor_id AS "monitorId", r.checked_at AS "checkedAt",
             r.status, r.reason, r.status_code AS "statusCode",
             r.dns_ms AS "dnsMs", r.tcp_ms AS "tcpMs", r.tls_ms AS "tlsMs",
             r.ttfb_ms AS "ttfbMs", r.total_ms AS "totalMs", r.error,
             r.is_recheck AS "isRecheck"
      FROM monitoring.monitor_ownership m
      JOIN monitoring.project_ownership p ON p.project_id = m.project_id
      LEFT JOIN LATERAL (
        SELECT * FROM monitoring.check_results c
        WHERE c.monitor_id = m.monitor_id
          AND (${before}::timestamptz IS NULL OR c.checked_at < ${before}::timestamptz)
        ORDER BY c.checked_at DESC
        LIMIT ${query.limit + 1}
      ) r ON true
      WHERE m.monitor_id = ${monitorId}::uuid AND p.owner_id = ${ownerId}::uuid
      ORDER BY r.checked_at DESC NULLS LAST
    `;
    if (!rows.length) throw new NotFoundException();
    const page = cursorPage(
      rows.flatMap((row) =>
        row.checkedAt
          ? [{ ...row, createdAt: row.checkedAt, id: monitorId }]
          : [],
      ),
      query.limit,
    );
    return {
      items: page.items.map((row) =>
        CheckHistoryItemSchema.parse({
          ...row,
          checkedAt: row.checkedAt?.toISOString(),
        }),
      ),
      nextCursor: page.nextCursor,
    };
  }
}
