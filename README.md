# Veylance

Veylance — проект платформы мониторинга сайтов и API: проверки по расписанию, показатели доступности и задержки, SSL, инциденты и уведомления.

Репозиторий использует Node.js 24, pnpm workspaces и Turborepo с общими конфигурациями TypeScript, ESLint и Prettier. Для приложений выбраны NestJS, Prisma, PostgreSQL, Redis и BullMQ, для веб-интерфейса — Next.js, Tailwind и shadcn/ui. Приложения и инфраструктура пока не реализованы.

Из корня репозитория доступны `pnpm lint`, `pnpm typecheck`, `pnpm test` и `pnpm format:check`; на Windows при ограничениях PowerShell используйте `pnpm.cmd`. Пока тестовых задач нет.

## Документация

- [Архитектура](docs/ARCHITECTURE.md) и [архитектурные решения](docs/adr/).
- [API](docs/API.md), [модель данных](docs/DATA-MODEL.md) и [события](docs/EVENTS.md).
- [Запуск и эксплуатация](docs/RUNBOOK.md), [наблюдаемость](docs/OBSERVABILITY.md) и [безопасность](docs/SECURITY.md).
- [Тестирование](docs/TESTING.md) и [правила интерфейса](docs/UI-GUIDELINES.md).
