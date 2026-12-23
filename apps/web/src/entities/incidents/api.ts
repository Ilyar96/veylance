import {
  IncidentSchema,
  IncidentTimelineEventSchema,
  createCursorPageSchema,
} from '@veylance/contracts';
import { z } from 'zod';
import { apiClient } from '@/shared/api/client';

const incidentPageSchema = createCursorPageSchema(IncidentSchema);

export type IncidentFilter = {
  status?: 'open' | 'closed';
  monitorId?: string;
};

export async function fetchIncidents(
  projectId: string,
  filter: IncidentFilter,
  cursor: string | null,
  limit = 20,
) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (filter.status) query.set('status', filter.status);
  if (filter.monitorId) query.set('monitorId', filter.monitorId);
  if (cursor) query.set('cursor', cursor);
  const response = await apiClient.request(
    `/api/projects/${encodeURIComponent(projectId)}/incidents?${query}`,
  );
  return incidentPageSchema.parse(await response.json());
}

export async function fetchIncident(id: string) {
  const response = await apiClient.request(
    `/api/incidents/${encodeURIComponent(id)}`,
  );
  return IncidentSchema.parse(await response.json());
}

export async function fetchIncidentEvents(id: string) {
  const response = await apiClient.request(
    `/api/incidents/${encodeURIComponent(id)}/events`,
  );
  return z.array(IncidentTimelineEventSchema).parse(await response.json());
}

export async function acknowledgeIncident(id: string) {
  const response = await apiClient.request(
    `/api/incidents/${encodeURIComponent(id)}/acknowledge`,
    { method: 'POST' },
  );
  return IncidentSchema.parse(await response.json());
}
