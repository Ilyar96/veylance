import type { MonitorStats } from '@veylance/contracts';

type Point = MonitorStats['points'][number];

export function groupUptime(stats: MonitorStats, count: number) {
  const start = Date.parse(stats.from);
  const duration = Date.parse(stats.to) - start;
  const hour = 60 * 60 * 1000;
  return Array.from({ length: count }, (_, index) => {
    const from = start + (duration * index) / count;
    const to = start + (duration * (index + 1)) / count;
    let checks = 0;
    let available = 0;
    for (const point of stats.points) {
      const bucket = Date.parse(point.bucket);
      const overlap = Math.max(
        0,
        Math.min(to, bucket + hour) - Math.max(from, bucket),
      );
      if (overlap && point.uptimePercent !== null) {
        const weight = (point.checks * overlap) / hour;
        checks += weight;
        available += (weight * point.uptimePercent) / 100;
      }
    }
    return { from, to, uptime: checks ? (available / checks) * 100 : null };
  });
}

export function simplifyPoints(points: Point[], maxPoints: number): Point[] {
  const size = Math.max(1, Math.ceil(points.length / maxPoints));
  const result: Point[] = [];
  for (let i = 0; i < points.length; i += size) {
    const group = points.slice(i, i + size);
    let segment: Point[] = [];
    const flush = () => {
      const first = segment[0];
      if (!first) return;
      const checks = segment.reduce((sum, point) => sum + point.checks, 0);
      const total = segment.reduce(
        (sum, point) => sum + (point.avgLatencyMs ?? 0) * point.checks,
        0,
      );
      result.push({
        ...first,
        checks,
        avgLatencyMs: checks ? total / checks : null,
      });
      segment = [];
    };
    for (const point of group) {
      if (point.avgLatencyMs === null) {
        flush();
        if (result.at(-1)?.avgLatencyMs !== null) result.push(point);
      } else {
        segment.push(point);
      }
    }
    flush();
  }
  return result;
}
