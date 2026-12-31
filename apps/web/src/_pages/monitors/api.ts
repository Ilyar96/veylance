import {
  CheckHistoryItemSchema,
  CurrentMonitorStatusSchema,
  MonitorSchema,
  MonitorStatsSchema,
  SslCertificateSummarySchema,
  type MonitorStatsQuery,
  createCursorPageSchema,
} from '@veylance/contracts';
import { z } from 'zod';
import { apiClient } from '@/shared/api/client';

const monitorPageSchema = createCursorPageSchema(MonitorSchema);
const checkPageSchema = createCursorPageSchema(CheckHistoryItemSchema);

export async function fetchStats(
  id: string,
  range: MonitorStatsQuery['range'],
) {
  const response = await apiClient.request(
    `/api/monitors/${encodeURIComponent(id)}/stats?${new URLSearchParams({ range })}`,
  );
  return MonitorStatsSchema.parse(await response.json());
}

export async function fetchMonitor(id: string) {
  const response = await apiClient.request(
    `/api/monitors/${encodeURIComponent(id)}`,
  );
  return MonitorSchema.parse(await response.json());
}

export async function fetchChecks(id: string, cursor: string | null) {
  const query = new URLSearchParams({ limit: '20' });
  if (cursor) query.set('cursor', cursor);
  const response = await apiClient.request(
    `/api/monitors/${encodeURIComponent(id)}/checks?${query}`,
  );
  return checkPageSchema.parse(await response.json());
}

export async function fetchMonitors(projectId: string, cursor: string | null) {
  const query = new URLSearchParams({ limit: '20' });
  if (cursor) query.set('cursor', cursor);
  const response = await apiClient.request(
    `/api/projects/${encodeURIComponent(projectId)}/monitors?${query}`,
  );
  return monitorPageSchema.parse(await response.json());
}

export async function fetchStatuses(projectId: string) {
  const response = await apiClient.request(
    `/api/projects/${encodeURIComponent(projectId)}/monitor-statuses`,
  );
  return z.array(CurrentMonitorStatusSchema).parse(await response.json());
}

export async function fetchCertificates(projectId: string) {
  const response = await apiClient.request(
    `/api/projects/${encodeURIComponent(projectId)}/ssl-certificates`,
  );
  return z.array(SslCertificateSummarySchema).parse(await response.json());
}
