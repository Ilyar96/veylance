# API

HTTP API и Swagger пока не реализованы. Общие контракты ответов определены в пакете `@veylance/contracts` на zod и используются как источник типов для backend и frontend.

## Базовые типы

- `IdSchema` — идентификатор сущности, UUID в строковом виде.
- `IsoDateTimeSchema` — момент времени в ISO 8601 с указанием смещения.

## Формат ошибки

Тело любой ошибки соответствует `ErrorResponseSchema`:

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Некорректные данные",
  "details": [{ "path": "url", "message": "Ожидается URL" }],
  "correlationId": "4f1c9e4a-3b2d-4c1e-9a7f-2d8e6b5c4a10"
}
```

`code` — стабильный машиночитаемый код, `message` — текст для человека, `details` присутствует только при ошибках отдельных полей и содержит путь к полю в точечной нотации, `correlationId` — сквозной идентификатор запроса для поиска в логах.

## Курсорная пагинация

Запрос описывается `CursorPaginationQuerySchema`: необязательный `cursor` и `limit` от 1 до 100, по умолчанию 20; строковое значение `limit` из query string приводится к числу. Ответ строится `createCursorPageSchema(itemSchema)` и содержит `items` и `nextCursor`, равный `null` на последней странице.
