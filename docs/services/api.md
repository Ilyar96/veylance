# API

NestJS-приложение на Express. Модуль auth поддерживает регистрацию, вход и управление сессиями. Публичный ключ доступен через `/.well-known/jwks.json`. Служебные `GET /health` и `GET /metrics` доступны без префикса. Swagger пока отсутствует. Маршруты, формат ошибок и правила валидации описаны в [API](../API.md).

| Переменная            | Назначение                                                                      | По умолчанию   |
| --------------------- | ------------------------------------------------------------------------------- | -------------- |
| `DATABASE_URL`        | URL PostgreSQL (`postgres:` или `postgresql:`)                                  | обязательна    |
| `REDIS_URL`           | URL Redis (`redis:` или `rediss:`)                                              | обязательна    |
| `API_PORT`            | HTTP-порт от 1 до 65535                                                         | `3000`         |
| `LOG_LEVEL`           | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`                    | `info`         |
| `JWT_PRIVATE_KEY`     | PKCS#8 PEM приватного P-256 ключа, закодированный base64                        | обязательна    |
| `JWT_KID`             | Идентификатор активного ключа                                                   | обязательна    |
| `JWT_ISSUER`          | Значение JWT issuer                                                             | `veylance`     |
| `JWT_AUDIENCE`        | Значение JWT audience                                                           | `veylance-api` |
| `REFRESH_TTL_SECONDS` | Срок refresh-cookie и токена, от 60 до 31536000 секунд                          | `2592000`      |
| `NODE_ENV`            | `development`, `test` или `production`; в production cookie помечаются `Secure` | `development`  |

Переменные загружаются из окружения и корневого `.env`; окружение имеет приоритет. Проверка зависимостей, метрики и корреляция описаны в [наблюдаемости](../OBSERVABILITY.md). Сборка и запуск — в [руководстве](../RUNBOOK.md).

В Compose приложение запускается от непривилегированного пользователя после готовности PostgreSQL и Redis и успешного применения миграций. `DATABASE_URL` и `REDIS_URL` передаются из `COMPOSE_DATABASE_URL` и `COMPOSE_REDIS_URL` в `.env`; настройки JWT также передаются в контейнер. Если `NODE_ENV` не задан, Compose использует `production`. Docker проверяет `GET /health`.
