import type { CurrentMonitorStatus, Monitor } from '@veylance/contracts';

export type DisplayStatus = 'up' | 'degraded' | 'down' | 'pending' | 'paused';

export const statusLabels: Record<DisplayStatus, string> = {
  up: 'Доступен',
  degraded: 'Нестабилен',
  down: 'Недоступен',
  pending: 'Ожидает проверки',
  paused: 'На паузе',
};

const durationFormatter = new Intl.NumberFormat('ru-RU', {
  maximumFractionDigits: 2,
});

export function formatDuration(value: number | null) {
  return value === null ? '—' : `${durationFormatter.format(value)} мс`;
}

export function monitorPath(projectId: string, monitorId: string) {
  return `/projects/${encodeURIComponent(projectId)}/monitors/${encodeURIComponent(monitorId)}`;
}

export function combineMonitors(
  monitors: Monitor[],
  statuses: CurrentMonitorStatus[],
) {
  const byId = new Map(statuses.map((status) => [status.monitorId, status]));
  return monitors.map((monitor) => {
    const latest = byId.get(monitor.id);
    const status: DisplayStatus = !monitor.enabled
      ? 'paused'
      : (latest?.status ?? 'pending');
    return { monitor, latest, status };
  });
}
