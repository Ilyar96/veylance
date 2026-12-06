# Аутентификация

Auth — модуль NestJS в API, а не отдельный процесс. Он отвечает за регистрацию, проверку пароля, выдачу ES256 access-токенов, refresh-сессии с ротацией и их отзыв. Пароли хэшируются Argon2id, refresh-токены хранятся в PostgreSQL только как хэши. Redis используется общим HTTP rate limiter API.

Маршруты: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `POST /api/auth/logout-all`, `GET /api/auth/me` и `GET /.well-known/jwks.json`. Форматы и требования к заголовкам описаны в [API](../API.md); cookie, ограничения отзыва и лимиты — в [безопасности](../SECURITY.md).

Модуль использует `DATABASE_URL`, `REDIS_URL`, `JWT_PRIVATE_KEY`, `JWT_KID`, `JWT_ISSUER`, `JWT_AUDIENCE`, `REFRESH_TTL_SECONDS`, `NODE_ENV` и настройки `RATE_LIMIT_*`. Описание значений и остальных переменных процесса — в [документации API](api.md). Решение о подписи и публикации ключа зафиксировано в [ADR 0007](../adr/0007-es256-jwks.md).
