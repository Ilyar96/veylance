# API

Регистрация доступна через `POST /api/auth/register`: запрос содержит `email` и `password`, успешный ответ (201) — `id`, `email`, `createdAt`, `updatedAt`, без пароля и его хэша. Swagger UI доступен на `/docs`, если `SWAGGER_ENABLED=true`; спецификация — на `/docs-json`. В UI для cookie-маршрутов нужно указать `X-Veylance-Request: 1`, а для защищённых маршрутов — access-токен через Authorize. Служебные `/health` и `/metrics` доступны без префикса. Общие контракты определены в пакете `@veylance/contracts` на zod.

## Сессия

`POST /api/auth/login` принимает `email` и `password`, устанавливает две cookie и возвращает 200 с телом `{ "accessToken": "..." }`. Неизвестный email и неверный пароль возвращают одинаковую ошибку 401. `POST /api/auth/refresh` использует refresh-cookie, ротирует её и возвращает новый access-токен в том же формате. `POST /api/auth/logout` отзывает семейство текущей cookie; `POST /api/auth/logout-all` требует access-токен и отзывает все семейства пользователя. Оба возвращают 204 и очищают cookie.

Для всех четырёх POST-запросов обязателен заголовок `X-Veylance-Request: 1`. `GET /api/auth/me` требует `Authorization: Bearer <accessToken>` и возвращает пользователя в том же формате, что регистрация. Отсутствующий, неверный или истёкший токен возвращает 401 в общем формате ошибки. Публичный ключ для проверки access-токена доступен в `GET /.well-known/jwks.json`. Безопасность cookie и ограничения отзыва описаны в [SECURITY.md](SECURITY.md).

## Базовые типы

- `IdSchema` — идентификатор сущности, UUID в строковом виде.
- `IsoDateTimeSchema` — момент времени в ISO 8601 с указанием смещения.

В `@veylance/contracts` также описаны `RegisterRequestSchema`, `LoginRequestSchema` и `UserSchema`. Схемы запросов приводят email к нижнему регистру, удаляют пробелы по краям, проверяют пароль длиной от 12 до 128 символов и отбрасывают лишние поля. Глобальный pipe применяет схемы к DTO, объявляющим статическое свойство `schema`.

## Формат ошибки

Глобальный обработчик возвращает формат `ErrorResponseSchema`:

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Некорректные данные",
  "details": [{ "path": "url", "message": "Ожидается URL" }],
  "correlationId": "4f1c9e4a-3b2d-4c1e-9a7f-2d8e6b5c4a10"
}
```

`code` — стабильный машиночитаемый код, `message` — текст для человека, `details` присутствует только при ошибках отдельных полей и содержит путь к полю в точечной нотации, `correlationId` — сквозной идентификатор запроса для поиска в логах.

Ошибки валидации имеют статус 400 и код `VALIDATION_FAILED`, нарушение уникальности — 409 и `CONFLICT`. Исключения NestJS используют код `HTTP_<статус>`. Неизвестные ошибки возвращают 500 и `INTERNAL_SERVER_ERROR` без внутренних деталей; ошибка записывается в лог.

При превышении лимита возвращается 429 с кодом `HTTP_429` и заголовком `Retry-After` в секундах. JSON и form-тела ограничены 64 КиБ; превышение возвращает 413.

## Курсорная пагинация

Запрос описывается `CursorPaginationQuerySchema`: необязательный `cursor` и `limit` от 1 до 100, по умолчанию 20; строковое значение `limit` из query string приводится к числу. Ответ строится `createCursorPageSchema(itemSchema)` и содержит `items` и `nextCursor`, равный `null` на последней странице.
