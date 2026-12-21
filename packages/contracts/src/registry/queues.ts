/**
 * Реестр имён очередей BullMQ. Имена очередей объявляются только здесь:
 * приложения и воркеры импортируют их из этого пакета.
 */
export const QUEUE_NAMES = {
  CHECKS: 'checks',
  EVENTS: 'events',
  NOTIFICATIONS: 'notifications',
} as const satisfies Record<string, string>;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];
