# Veylance

Veylance — проект платформы мониторинга сайтов и API: проверки по расписанию, показатели доступности и задержки, SSL, инциденты и уведомления.

Для уведомлений об открытии и закрытии инцидентов настройте канал проекта в веб-интерфейсе или [через API](docs/API.md#каналы-уведомлений). Поддерживаются email и Telegram; локально письма отправляются в [Mailpit](docs/services/notifications.md).

Репозиторий использует Node.js 24, pnpm workspaces и Turborepo с общими конфигурациями TypeScript, ESLint и Prettier. Docker Compose предоставляет PostgreSQL с TimescaleDB, Redis и Mailpit для локальной разработки. Пакеты содержат Prisma-клиент, общие контракты и средства наблюдаемости. API поддерживает регистрацию, управление сессиями, проектами и настройками мониторов пользователя. Worker выполняет HTTP-проверки по расписанию, сохраняет результаты и публикует события. Web поддерживает регистрацию, проекты, мониторы и историю проверок.

API также предоставляет [Socket.IO-события](docs/EVENTS.md#realtime) проверок и инцидентов авторизованным подписчикам проекта; веб-интерфейс использует realtime с резервным опросом.

[API статистики](docs/API.md#статистика-монитора) возвращает почасовой ряд и сводку за 24 часа, 7 или 30 дней; они отображаются на странице монитора. Для локальной демонстрации доступен [сид](docs/RUNBOOK.md#демонстрационные-данные).

Из корня репозитория доступны `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test` и `pnpm format:check`; отдельная команда `pnpm test:e2e` требует работающего Docker, а `pnpm test:ui` — тестового стека и браузера Playwright. На Windows при ограничениях PowerShell используйте `pnpm.cmd`.

Для запуска скопируйте `.env.example` в `.env`, выполните `pnpm auth:generate-key` и внесите выведенные значения ключа и идентификатора в `.env`. Не публикуйте приватный ключ. Затем выполните `pnpm stack:up`. Миграции применяются автоматически; web доступен на порту 3003, API — на 3000, worker — на 3001, тестовая цель доступна только внутри сети Compose. Swagger UI на `/docs` включается через `SWAGGER_ENABLED=true`. Остановка — `pnpm stack:down`. Для запуска приложений на хосте используйте `pnpm infra:up`, `pnpm db:migrate` и `pnpm dev`. Подробнее о настройке и сбросе данных — в [руководстве по эксплуатации](docs/RUNBOOK.md).

## Интерфейс

![Список мониторов на телефоне](docs/screenshots/monitors-360.png)

![Список мониторов на настольном экране](docs/screenshots/monitors-1280.png)

![График статистики на телефоне](docs/screenshots/statistics-360.png)

![Статистика монитора на настольном экране](docs/screenshots/statistics-1280.png)

## Документация

- [Архитектура](docs/ARCHITECTURE.md) и [архитектурные решения](docs/adr/).
- [API](docs/API.md), [модель данных](docs/DATA-MODEL.md) и [события](docs/EVENTS.md).
- [Запуск и эксплуатация](docs/RUNBOOK.md), [наблюдаемость](docs/OBSERVABILITY.md) и [безопасность](docs/SECURITY.md).
- [Тестирование](docs/TESTING.md) и [правила интерфейса](docs/UI-GUIDELINES.md).
- [Веб-приложение](docs/services/web.md).
- [Тестовая HTTP-цель](docs/services/mock-target.md).
