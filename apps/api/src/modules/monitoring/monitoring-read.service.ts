import { BadRequestException, Inject, NotFoundException } from '@nestjs/common';
import {
  CheckHistoryItemSchema,
  CurrentMonitorStatusSchema,
  MonitorStatsSchema,
  SslCertificateSummarySchema,
  type CheckHistoryItem,
  type CursorPage,
  type CursorPaginationQuery,
  type CurrentMonitorStatus,
  type MonitorStats,
  type MonitorStatsQuery,
  type SslCertificateSummary,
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

interface CertificateRow {
  monitorId: string | null;
  origin: string | null;
  checkedAt: Date | null;
  validTo: Date | null;
  issuer: unknown;
  trustError: string | null;
  lastError: string | null;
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

interface StatsRow {
  bucket: Date;
  checks: number;
  available: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
  totalChecks: number;
  totalAvailable: number;
  totalAvgLatencyMs: number | null;
  totalP95LatencyMs: number | null;
}

const RANGE_HOURS: Record<MonitorStatsQuery['range'], number> = {
  '24h': 24,
  '7d': 168,
  '30d': 720,
};

function uptime(checks: number, available: number): number | null {
  return checks === 0 ? null : (100 * available) / checks;
}

export class MonitoringReadService {
  constructor(@Inject(MONITORING_DB) private readonly db: PrismaClient) {}

  async certificates(
    ownerId: string,
    projectId: string,
  ): Promise<SslCertificateSummary[]> {
    const rows = await this.db.$queryRaw<CertificateRow[]>`
      SELECT c.monitor_id AS "monitorId", c.origin, c.checked_at AS "checkedAt",
             c.valid_to AS "validTo", c.issuer, c.trust_error AS "trustError",
             c.last_error AS "lastError"
      FROM monitoring.project_ownership p
      LEFT JOIN monitoring.monitor_ownership m ON m.project_id = p.project_id
      LEFT JOIN monitoring.ssl_certificates c ON c.monitor_id = m.monitor_id
      WHERE p.project_id = ${projectId}::uuid AND p.owner_id = ${ownerId}::uuid
      ORDER BY c.monitor_id
    `;
    if (!rows.length) throw new NotFoundException();
    const now = Date.now();
    return rows
      .filter((row) => row.monitorId !== null)
      .map((row) =>
        SslCertificateSummarySchema.parse({
          ...row,
          checkedAt: row.checkedAt?.toISOString(),
          validTo: row.validTo?.toISOString() ?? null,
          expired: row.validTo ? row.validTo.getTime() <= now : null,
          daysRemaining: row.validTo
            ? Math.ceil((row.validTo.getTime() - now) / 86_400_000)
            : null,
        }),
      );
  }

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

  async stats(
    ownerId: string,
    monitorId: string,
    range: MonitorStatsQuery['range'],
  ): Promise<MonitorStats> {
    const hour = 60 * 60 * 1000;
    const end = new Date(Math.floor(Date.now() / hour) * hour + hour);
    const start = new Date(end.getTime() - RANGE_HOURS[range] * hour);
    const rows = await this.db.$queryRaw<StatsRow[]>`
      WITH owned AS (
        SELECT m.monitor_id
        FROM monitoring.monitor_ownership m
        JOIN monitoring.project_ownership p ON p.project_id = m.project_id
        WHERE m.monitor_id = ${monitorId}::uuid AND p.owner_id = ${ownerId}::uuid
      ),
      stats AS MATERIALIZED (
        SELECT s.bucket, s.checks, s.available_checks, s.avg_latency_ms, s.latency_values
        FROM monitoring.check_results_hourly_distribution s
        WHERE s.monitor_id = ${monitorId}::uuid
          AND s.bucket >= ${start}::timestamptz AND s.bucket < ${end}::timestamptz
          AND EXISTS (SELECT 1 FROM owned)
      ),
      summary AS (
        SELECT COALESCE(sum(checks), 0)::float8 AS checks,
               COALESCE(sum(available_checks), 0)::float8 AS available,
               sum(avg_latency_ms * checks) / NULLIF(sum(checks), 0) AS avg_latency_ms
        FROM stats
      ),
      percentile AS (
        SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY value) AS p95
        FROM stats s CROSS JOIN LATERAL unnest(s.latency_values) AS value
      )
      SELECT buckets.bucket, COALESCE(s.checks, 0)::float8 AS checks,
             COALESCE(s.available_checks, 0)::float8 AS available,
             s.avg_latency_ms AS "avgLatencyMs",
             (SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY value)
              FROM unnest(s.latency_values) AS value) AS "p95LatencyMs",
             summary.checks AS "totalChecks", summary.available AS "totalAvailable",
             summary.avg_latency_ms AS "totalAvgLatencyMs",
             percentile.p95 AS "totalP95LatencyMs"
      FROM owned
      CROSS JOIN generate_series(
        ${start}::timestamptz, ${end}::timestamptz - INTERVAL '1 hour', INTERVAL '1 hour'
      ) AS buckets(bucket)
      CROSS JOIN summary CROSS JOIN percentile
      LEFT JOIN stats s ON s.bucket = buckets.bucket
      ORDER BY buckets.bucket
    `;
    const first = rows[0];
    if (!first) throw new NotFoundException();
    return MonitorStatsSchema.parse({
      monitorId,
      range,
      from: start.toISOString(),
      to: end.toISOString(),
      summary: {
        checks: first.totalChecks,
        uptimePercent: uptime(first.totalChecks, first.totalAvailable),
        avgLatencyMs: first.totalAvgLatencyMs,
        p95LatencyMs: first.totalP95LatencyMs,
      },
      points: rows.map((row) => ({
        bucket: row.bucket.toISOString(),
        checks: row.checks,
        uptimePercent: uptime(row.checks, row.available),
        avgLatencyMs: row.avgLatencyMs,
        p95LatencyMs: row.p95LatencyMs,
      })),
    });
  }
}
