# API

NestJS-приложение на Express. Модуль auth поддерживает регистрацию, вход и управление сессиями; модуль [projects](projects.md) — управление проектами и мониторами владельца. Публичный ключ доступен через `/.well-known/jwks.json`. Служебные `GET /health` и `GET /metrics` доступны без префикса. Swagger доступен по настройке. Маршруты, формат ошибок и правила валидации описаны в [API](../API.md).

Модуль monitoring управляет расписаниями задач в Redis и предоставляет API подтверждённых статусов и истории проверок. Bull Board доступен только в режиме разработки и защищён отдельными учётными данными, см. [руководство](../RUNBOOK.md).

В схеме monitoring поддерживаются транзакционные проекции владельцев проектов и принадлежности мониторов, используемые для проверки доступа независимо от наличия проверок. Синхронизация и её ограничения описаны в [ADR 0007](../adr/0007-monitoring-ownership-projection.md).

| Переменная               | Назначение                                                                      | По умолчанию   |
| ------------------------ | ------------------------------------------------------------------------------- | -------------- |
| `DATABASE_URL`           | URL PostgreSQL (`postgres:` или `postgresql:`)                                  | обязательна    |
| `REDIS_URL`              | URL Redis (`redis:` или `rediss:`)                                              | обязательна    |
| `API_PORT`               | HTTP-порт от 1 до 65535                                                         | `3000`         |
| `LOG_LEVEL`              | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`                    | `info`         |
| `JWT_PRIVATE_KEY`        | PKCS#8 PEM приватного P-256 ключа, закодированный base64                        | обязательна    |
| `JWT_KID`                | Идентификатор активного ключа                                                   | обязательна    |
| `JWT_ISSUER`             | Значение JWT issuer                                                             | `veylance`     |
| `JWT_AUDIENCE`           | Значение JWT audience                                                           | `veylance-api` |
| `REFRESH_TTL_SECONDS`    | Срок refresh-cookie и токена, от 60 до 31536000 секунд                          | `2592000`      |
| `NODE_ENV`               | `development`, `test` или `production`; в production cookie помечаются `Secure` | `development`  |
| `TRUST_PROXY_HOPS`       | Число доверенных прокси, от 0 до 10                                             | `0`            |
| `CORS_ORIGINS`           | Список точных HTTP(S) origin через запятую                                      | пусто          |
| `SWAGGER_ENABLED`        | Включить Swagger: `true` или `false`                                            | `false`        |
| `BULL_BOARD_USER`        | Имя пользователя панели в режиме разработки                                     | пусто          |
| `BULL_BOARD_PASSWORD`    | Пароль панели в режиме разработки                                               | пусто          |
| `RATE_LIMIT_TTL_SECONDS` | Окно и длительность блокировки, от 1 до 86400 секунд                            | `60`           |
| `RATE_LIMIT_GLOBAL`      | Запросы на IP за окно, кроме служебных                                          | `300`          |
| `MONITOR_LIMIT_PER_USER` | Максимум мониторов пользователя, от 1 до 100000                                 | `100`          |
| `RATE_LIMIT_AUTH_IP`     | Запросы login, register и refresh на IP за окно                                 | `10`           |
| `RATE_LIMIT_LOGIN_EMAIL` | Запросы login на email за окно                                                  | `10`           |

Переменные загружаются из окружения и корневого `.env`; окружение имеет приоритет. Проверка зависимостей, метрики и корреляция описаны в [наблюдаемости](../OBSERVABILITY.md). Сборка и запуск — в [руководстве](../RUNBOOK.md).

В Compose приложение запускается от непривилегированного пользователя после готовности PostgreSQL и Redis и успешного применения миграций. `DATABASE_URL` и `REDIS_URL` передаются из `COMPOSE_DATABASE_URL` и `COMPOSE_REDIS_URL` в `.env`; настройки JWT и HTTP-защиты также передаются в контейнер. Если `NODE_ENV` не задан, Compose использует `production`. Docker проверяет `GET /health`.
