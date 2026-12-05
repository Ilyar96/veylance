# Архитектура

## Текущее устройство

Монорепозиторий использует pnpm workspaces и Turborepo. Пакет `packages/config` содержит общие конфигурации TypeScript, ESLint и Prettier. Пакет `packages/db` предоставляет Prisma-клиент с отдельными схемами PostgreSQL для модулей, `packages/contracts` — zod-схемы базовых типов, формата ошибки, пагинации и реестр имён очередей и событий. `packages/observability` предоставляет логирование, контекст корреляции, проверки зависимостей и метрики процесса. Пакеты — ESM и собираются в `dist`. Compose-профиль `infra` запускает PostgreSQL с TimescaleDB, Redis и Mailpit; PostgreSQL хранит данные в именованном томе.

API работает на NestJS с Express, worker — как NestJS application context с отдельным служебным HTTP-сервером. Оба проверяют PostgreSQL и Redis и публикуют метрики; бизнес-модули не реализованы. [API](services/api.md) и [worker](services/worker.md) используют общие средства наблюдаемости, но имеют отдельные процессы и порты.

Compose-профиль `apps` собирает отдельные образы API и worker и запускает одноразовый контейнер миграций после готовности PostgreSQL. Приложения стартуют после успешного применения миграций и готовности PostgreSQL и Redis.

```mermaid
flowchart LR
  M[Миграции] --> PG[(PostgreSQL)]
  API --> PG
  API --> Redis[(Redis)]
  Worker --> PG
  Worker --> Redis
```

## Архитектурные решения

Предусмотрены бизнес-модули с собственными схемами данных и обмен через общие контракты. По мере необходимости модули могут выделяться в сервисы.

Для будущего веб-приложения принят Feature-Sliced Design в сочетании с Next.js App Router; приложение ещё не создано. Границы слоёв и интеграция с маршрутизатором описаны в [ADR 0006](adr/0006-frontend-fsd.md).

Решения и их последствия описаны в [ADR](adr/).
