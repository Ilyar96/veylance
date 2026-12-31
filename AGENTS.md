# Правила работы с Veylance

Актуализируйте эти правила при изменении команд, структуры или соглашений.

## Команды из корня

- `pnpm dev` — запуск доступных задач разработки.
- `pnpm build` — сборка доступных пакетов.
- `pnpm lint`, `pnpm typecheck` — проверки корневых файлов Playwright и пакетов через Turborepo; `pnpm test` — тесты пакетов через Turborepo.
- `pnpm test:e2e` — интеграционные HTTP-тесты с изолированными контейнерами PostgreSQL и Redis; нужен Docker.
- `pnpm test:ui` — браузерные тесты Playwright против отдельно запущенного тестового стека; настройка описана в `docs/TESTING.md`.
- `pnpm format` — форматирование, `pnpm format:check` — проверка форматирования.
- `pnpm infra:up`, `pnpm infra:down`, `pnpm infra:logs` — запуск с ожиданием готовности, остановка и просмотр логов инфраструктуры.
- `pnpm stack:up`, `pnpm stack:down` — сборка и запуск полного Compose-стека с миграциями, остановка без удаления данных.
- `pnpm obs:up`, `pnpm obs:down` — запуск полного стека с Prometheus, Grafana и экспортерами; остановка только наблюдаемости без удаления данных.
- `pnpm db:generate`, `pnpm db:migrate`, `pnpm db:deploy` — генерация Prisma-клиента, создание и применение миграций в разработке, применение миграций без диалогов.
- `pnpm db:seed:demo <owner-uuid>` — добавление демонстрационной истории в локальную базу после подтверждения; не использовать в production.
- `pnpm auth:generate-key` — генерация приватного ES256-ключа и `kid` для локальной настройки; вывод содержит секрет.

На Windows при ограничениях политики PowerShell используйте `pnpm.cmd` вместо `pnpm`. Тесты есть в `packages/contracts`, `packages/observability`, `apps/api`, `apps/worker`, `apps/mock-target` и `apps/web`.

## Структура

Если доступен локальный план `temp/docs/PLAN.md`, подробная целевая структура описана в разделе 3. Каталог `temp/` игнорируется Git и может отсутствовать в другой копии репозитория. Существуют пакеты `packages/config`, `packages/db`, `packages/contracts`, `packages/observability` и приложения `apps/api`, `apps/worker`, `apps/mock-target`; инфраструктура находится в `infra/compose`:

- `apps/api`, `apps/worker`, `apps/web`, `apps/mock-target` — приложения и тестовая цель.
- `packages/contracts`, `packages/db`, `packages/observability`, `packages/config` — контракты, база, наблюдаемость и общие конфигурации.
- `infra/compose`, `infra/prometheus`, `infra/grafana` — инфраструктура, конфигурация сбора метрик и дашборды как код.
- `docs/`, `.github/`, `.vscode/mcp.json` — документация, инструкции и MCP-серверы.

## Формат пакетов

- Все пакеты и приложения — ESM: `"type": "module"` в `package.json`, относительные импорты с расширением `.js`.
- Библиотеки собираются `tsc` в `dist` вместе с `.d.ts` по `tsconfig.build.json`; `exports` указывает на `dist`. Тесты и конфиги исключены из сборки, но входят в `tsconfig.json` для typecheck и ESLint.
- Общий tsconfig для библиотек — `@veylance/config/tsconfig/library.json` (`module` и `moduleResolution` `NodeNext`).
- Тестовый раннер — Vitest, скрипт `test` в пакете запускает `vitest run`; подробности в [docs/TESTING.md](docs/TESTING.md).
- Prisma-клиент генерируется в `packages/db/src/generated` (игнорируется Git) задачей Turborepo `db:generate`, от которой зависят `build`, `lint` и `typecheck`. Prisma читает `DATABASE_URL` из корневого `.env` через `prisma.config.ts`.
- API и worker читают `process.env` только в `src/config/env.ts`, web — в `src/shared/config/env.ts`; общие служебные средства находятся в `@veylance/observability`. Задачи `dev`, `lint`, `typecheck` и `test` предварительно собирают зависимости workspace.
- В API схемы `@Body` и `@Query` привязываются явно через `new ZodValidationPipe(Dto.schema)`: `tsx` в режиме разработки не генерирует метаданные типов для глобального pipe.

## Frontend

`apps/web` использует Feature-Sliced Design вместе с Next.js App Router. Правила слоёв и маршрутов — в [инструкции frontend](.github/instructions/frontend.instructions.md) и [ADR 0006](docs/adr/0006-frontend-fsd.md); запуск, прокси и проверка сессии — в [описании web](docs/services/web.md).

## Границы модулей

1. Модули общаются только через контракты `packages/contracts`: имена очередей, payload событий и DTO. Прямой импорт чужого сервиса или репозитория запрещён; обеспечивайте это через `no-restricted-imports`.
2. У каждого модуля своя схема PostgreSQL: `auth`, `projects`, `monitoring`, `incidents`, `notifications`. Между схемами нет внешних ключей и JOIN; передаются только идентификаторы. Соглашения Prisma описаны в [docs/DATA-MODEL.md](docs/DATA-MODEL.md).
3. JWT подписывается асимметрично через ES256, публичный ключ доступен через JWKS; сервисы проверяют токен локально без обращения к Auth.
4. Сквозной `correlationId` передаётся от HTTP-запроса в данные задачи и логи.

Исключение на уровне инфраструктуры общей базы: триггеры синхронизируют идентификаторы владения в `monitoring` и `incidents` в транзакции изменений `projects`; ограничения и замена при разделении баз описаны в [ADR 0007](docs/adr/0007-monitoring-ownership-projection.md) и [ADR 0008](docs/adr/0008-incident-project-ownership.md).

Это архитектурные требования: схемы, базовые контракты и каркасы приложений созданы; модуль auth поддерживает регистрацию и сессии, модуль projects — управление проектами и настройками мониторов владельца. Модуль monitoring управляет расписаниями BullMQ и предоставляет владельцу статусы и историю проверок, worker выполняет HTTP-проверки, сохраняет результаты и публикует события. Модуль incidents в worker открывает и закрывает инциденты и публикует события в очередь уведомлений, а API предоставляет чтение и подтверждение. Модуль [notifications](docs/services/notifications.md) управляет каналами через API и отправляет email в worker. Проекция владения проектами в `notifications` также поддерживается триггерами общей базы.

## Документация и решения

- Сверяйте API библиотек с актуальной документацией через Context7 перед их использованием.
- Обновляйте связанную документацию в том же коммите, что и код; маршрутизация изменений и шаблоны описаны в [docs-sync](.github/skills/docs-sync/SKILL.md).
- Если доступны локальные `temp/docs/PLAN.md` и `temp/docs/JOURNAL.md`, отмечайте выполненные шаги в плане и записывайте итоги каждой рабочей сессии в журнале.
- В `docs/` храните актуальную документацию; документы для ещё не реализованных компонентов создавайте по мере необходимости.
- При расхождении плана с реальностью остановитесь и спросите пользователя либо оформите ADR до продолжения работы по изменённому решению.

## Проверки готовности

Проходят `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`; `pnpm infra:up` поднимает инфраструктуру с нуля, `pnpm db:migrate` применяет миграции на чистой базе; обновлены связанные документы, локальные журнал и чекбоксы плана при их наличии и `CHANGELOG.md`. Если критерий неприменим, явно зафиксируйте это и причину в журнале при его наличии.
