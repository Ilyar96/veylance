import type { Incident, IncidentTimelineEvent } from '@veylance/contracts';

export type IncidentState = 'open' | 'acknowledged' | 'closed';

export const incidentStateLabels: Record<IncidentState, string> = {
  open: 'Открыт',
  acknowledged: 'Подтверждён',
  closed: 'Закрыт',
};

export const eventLabels: Record<IncidentTimelineEvent['type'], string> = {
  'incident.opened': 'Инцидент открыт',
  'incident.acknowledged': 'Инцидент подтверждён',
  'incident.resolved': 'Инцидент закрыт',
};

const reasonLabels: Record<string, string> = {
  timeout: 'Превышено время ожидания ответа',
  dns: 'Не удалось определить адрес сервера',
  tls: 'Не удалось установить защищённое соединение',
  connection: 'Не удалось подключиться к серверу',
  ssrf: 'Адрес заблокирован правилами безопасности',
  redirect: 'Не удалось выполнить перенаправление',
  status: 'Сервер вернул неожиданный HTTP-код',
  keyword: 'В ответе не найдено ожидаемое ключевое слово',
};

export function reasonLabel(reason: string) {
  return reasonLabels[reason] ?? reason;
}

export function incidentState(incident: Incident): IncidentState {
  if (incident.resolvedAt) return 'closed';
  return incident.acknowledgedAt ? 'acknowledged' : 'open';
}

export function incidentPath(id: string, projectId: string) {
  return `/incidents/${encodeURIComponent(id)}?project=${encodeURIComponent(projectId)}`;
}

export function incidentDurationMs(incident: Incident, now: number) {
  const end = incident.resolvedAt ? Date.parse(incident.resolvedAt) : now;
  return Math.max(0, end - Date.parse(incident.startedAt));
}

export function formatIncidentDuration(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds < 60) return `${seconds} с`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} мин ${seconds % 60} с`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ч ${minutes % 60} мин`;
  return `${Math.floor(hours / 24)} д ${hours % 24} ч`;
}

export function sortTimeline(events: IncidentTimelineEvent[]) {
  return [...events].sort(
    (left, right) =>
      Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
      left.id.localeCompare(right.id),
  );
}
