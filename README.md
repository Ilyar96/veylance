# Veylance

Veylance — проект платформы мониторинга сайтов и API: проверки по расписанию, показатели доступности и задержки, SSL, инциденты и уведомления.

Репозиторий использует Node.js 24, pnpm workspaces и Turborepo с общими конфигурациями TypeScript, ESLint и Prettier. Docker Compose предоставляет PostgreSQL с TimescaleDB, Redis и Mailpit для локальной разработки. Пакет `@veylance/db` содержит Prisma-клиент с отдельными схемами PostgreSQL для модулей, `@veylance/contracts` — общие zod-схемы. Приложения пока не реализованы.

Из корня репозитория доступны `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test` и `pnpm format:check`; на Windows при ограничениях PowerShell используйте `pnpm.cmd`.

Для запуска инфраструктуры скопируйте `.env.example` в `.env` и выполните `pnpm infra:up`, затем примените миграции командой `pnpm db:migrate`. Подробнее о настройке, остановке и сбросе данных — в [руководстве по эксплуатации](docs/RUNBOOK.md).

## Документация

- [Архитектура](docs/ARCHITECTURE.md) и [архитектурные решения](docs/adr/).
- [API](docs/API.md), [модель данных](docs/DATA-MODEL.md) и [события](docs/EVENTS.md).
- [Запуск и эксплуатация](docs/RUNBOOK.md), [наблюдаемость](docs/OBSERVABILITY.md) и [безопасность](docs/SECURITY.md).
- [Тестирование](docs/TESTING.md) и [правила интерфейса](docs/UI-GUIDELINES.md).
