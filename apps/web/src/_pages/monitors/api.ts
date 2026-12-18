import {
  CheckHistoryItemSchema,
  CurrentMonitorStatusSchema,
  MonitorSchema,
  ProjectSchema,
  createCursorPageSchema,
} from '@veylance/contracts';
import { z } from 'zod';
import { apiClient } from '@/shared/api/client';

const projectPageSchema = createCursorPageSchema(ProjectSchema);
const monitorPageSchema = createCursorPageSchema(MonitorSchema);
const checkPageSchema = createCursorPageSchema(CheckHistoryItemSchema);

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

export async function fetchProjects() {
  const projects = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: '100' });
    if (cursor) query.set('cursor', cursor);
    const response = await apiClient.request(`/api/projects?${query}`);
    const page = projectPageSchema.parse(await response.json());
    projects.push(...page.items);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) {
      throw new Error('API вернул повторяющийся курсор проектов.');
    }
    if (cursor) seen.add(cursor);
  } while (cursor);
  return projects;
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
