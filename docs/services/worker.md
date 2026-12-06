# Worker

NestJS application context без бизнес-HTTP-маршрутов. Отдельный HTTP-сервер предоставляет только `GET /health` и `GET /metrics`. Worker потребляет очередь `checks`, проверяет данные задач и записывает их идентификаторы и `correlationId` в журнал; сетевые проверки пока не выполняются.

| Переменная     | Назначение                                                   | По умолчанию |
| -------------- | ------------------------------------------------------------ | ------------ |
| `DATABASE_URL` | URL PostgreSQL (`postgres:` или `postgresql:`)               | обязательна  |
| `REDIS_URL`    | URL Redis (`redis:` или `rediss:`)                           | обязательна  |
| `WORKER_PORT`  | Служебный HTTP-порт от 1 до 65535                            | `3001`       |
| `LOG_LEVEL`    | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` | `info`       |

Переменные загружаются из окружения и корневого `.env`; окружение имеет приоритет. Проверка зависимостей, метрики и корреляция описаны в [наблюдаемости](../OBSERVABILITY.md). Сборка и запуск — в [руководстве](../RUNBOOK.md).

В Compose приложение запускается от непривилегированного пользователя после готовности PostgreSQL и Redis и успешного применения миграций. `DATABASE_URL` и `REDIS_URL` передаются из `COMPOSE_DATABASE_URL` и `COMPOSE_REDIS_URL` в `.env`; Docker проверяет `GET /health`.
