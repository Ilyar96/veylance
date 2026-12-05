/**
 * Реестр имён очередей BullMQ. Имена очередей объявляются только здесь:
 * приложения и воркеры импортируют их из этого пакета. Пока пуст.
 */
export const QUEUE_NAMES = {} as const satisfies Record<string, string>;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];
