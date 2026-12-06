# API

NestJS-приложение на Express. `POST /api/auth/register` создаёт пользователя; вход и токены пока не реализованы. Служебные `GET /health` и `GET /metrics` доступны без префикса. Swagger и JWKS пока отсутствуют. Формат ошибок и правила валидации описаны в [API](../API.md).

| Переменная     | Назначение                                                   | По умолчанию |
| -------------- | ------------------------------------------------------------ | ------------ |
| `DATABASE_URL` | URL PostgreSQL (`postgres:` или `postgresql:`)               | обязательна  |
| `REDIS_URL`    | URL Redis (`redis:` или `rediss:`)                           | обязательна  |
| `API_PORT`     | HTTP-порт от 1 до 65535                                      | `3000`       |
| `LOG_LEVEL`    | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` | `info`       |

Переменные загружаются из окружения и корневого `.env`; окружение имеет приоритет. Проверка зависимостей, метрики и корреляция описаны в [наблюдаемости](../OBSERVABILITY.md). Сборка и запуск — в [руководстве](../RUNBOOK.md).

В Compose приложение запускается от непривилегированного пользователя после готовности PostgreSQL и Redis и успешного применения миграций. `DATABASE_URL` и `REDIS_URL` передаются из `COMPOSE_DATABASE_URL` и `COMPOSE_REDIS_URL` в `.env`; Docker проверяет `GET /health`.
