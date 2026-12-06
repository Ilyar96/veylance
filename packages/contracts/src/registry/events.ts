export const EVENT_NAMES = {
  MONITOR_CREATED: 'monitor.created',
  MONITOR_UPDATED: 'monitor.updated',
  MONITOR_DELETED: 'monitor.deleted',
} as const satisfies Record<string, string>;

export type EventName = (typeof EVENT_NAMES)[keyof typeof EVENT_NAMES];
