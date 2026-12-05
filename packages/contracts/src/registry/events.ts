/**
 * Реестр имён доменных событий. Схема payload добавляется рядом с именем события
 * при его появлении; формат имени: `<модуль>.<сущность>.<действие>`. Пока пуст.
 */
export const EVENT_NAMES = {} as const satisfies Record<string, string>;

export type EventName = (typeof EVENT_NAMES)[keyof typeof EVENT_NAMES];
