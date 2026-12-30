import { describe, expect, it } from 'vitest';
import type { MonitorStats } from '@veylance/contracts';
import { groupUptime, simplifyPoints } from './statistics-model';

const point = (
  bucket: string,
  checks: number,
  uptimePercent: number | null,
  avgLatencyMs: number | null,
) => ({
  bucket,
  checks,
  uptimePercent,
  avgLatencyMs,
  p95LatencyMs: avgLatencyMs,
});
const stats: MonitorStats = {
  monitorId: '22222222-2222-4222-8222-222222222222',
  range: '24h',
  from: '2026-01-01T00:00:00.000Z',
  to: '2026-01-01T03:00:00.000Z',
  summary: {
    checks: 3,
    uptimePercent: 33.333,
    avgLatencyMs: 20,
    p95LatencyMs: 30,
  },
  points: [
    point('2026-01-01T00:00:00.000Z', 1, 100, 10),
    point('2026-01-01T01:00:00.000Z', 2, 0, 30),
    point('2026-01-01T02:00:00.000Z', 0, null, null),
  ],
};

describe('statistics grouping', () => {
  it('weights uptime by checks and keeps empty periods separate', () => {
    const groups = groupUptime(stats, 2);
    expect(groups[0]?.uptime).toBeCloseTo(50);
    expect(groups[1]?.uptime).toBe(0);
    expect(groupUptime(stats, 3).map((group) => group.uptime)).toEqual([
      100,
      0,
      null,
    ]);
    expect(groupUptime(stats, 90)).toHaveLength(90);
  });

  it('does not connect latency across a missing hour when simplifying', () => {
    expect(
      simplifyPoints(stats.points, 2).map((item) => item.avgLatencyMs),
    ).toEqual([70 / 3, null]);
    expect(
      simplifyPoints(stats.points, 1).map((item) => item.avgLatencyMs),
    ).toEqual([70 / 3, null]);
    expect(
      simplifyPoints(
        [...stats.points, point('2026-01-01T03:00:00.000Z', 1, 100, 40)],
        1,
      ).map((item) => item.avgLatencyMs),
    ).toEqual([70 / 3, null, 40]);
  });
});
