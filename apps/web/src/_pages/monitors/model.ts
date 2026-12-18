import type { CurrentMonitorStatus, Monitor } from '@veylance/contracts';

export type DisplayStatus = 'up' | 'degraded' | 'down' | 'pending' | 'paused';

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
