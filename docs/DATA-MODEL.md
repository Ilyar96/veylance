# Модель данных

Схема данных описана в `packages/db/prisma/schema.prisma` и управляется Prisma Migrate. Решение об отдельных схемах PostgreSQL для модулей описано в [ADR 0003](adr/0003-prisma-module-schemas.md).

## Схемы PostgreSQL

| Схема           | Владелец                      |
| --------------- | ----------------------------- |
| `auth`          | Модуль аутентификации         |
| `projects`      | Модуль проектов и мониторов   |
| `monitoring`    | Модуль проверок и результатов |
| `incidents`     | Модуль инцидентов             |
| `notifications` | Модуль уведомлений            |

Схемы созданы миграцией `20261205120000_init_module_schemas` через `CREATE SCHEMA IF NOT EXISTS`: Prisma не создаёт схемы, в которых нет моделей. Таблицы `auth` описаны миграцией `20261205170000_auth_users`, таблицы проектов и мониторов — `20261206082145_projects` и `20261206083010_monitors`, таблицы результатов — `20261206100813_check_results` и `20261206100956_deleted_monitors`. В схемах `incidents` и `notifications` моделей пока нет.

## Auth

```mermaid
erDiagram
  users ||--o{ refresh_tokens : "user_id"
  users {
    uuid id PK
    text email UK
    text password_hash
    timestamptz created_at
    timestamptz updated_at
  }
  refresh_tokens {
    uuid id PK
    uuid user_id FK
    text token_hash UK
    uuid family_id
    timestamptz expires_at
    timestamptz revoked_at
    timestamptz created_at
  }
```

Email уникален и ограничение БД требует нижний регистр. API записывает пользователей при регистрации; хранятся только хэши паролей. В таблице токенов хранятся SHA-256-хэши случайных refresh-токенов, время истечения и отзыва. Токены индексируются по пользователю и семейству; удаление пользователя каскадно удаляет его токены. Записи отозванных токенов сохраняются для обнаружения повторного использования.

## Projects

`projects.projects` хранит UUID `id`, UUID `owner_id`, `name`, `created_at` и `updated_at`. Владелец хранится без межсхемного внешнего ключа; удаление пользователя не удаляет проект автоматически. Составной индекс `(owner_id, created_at, id)` поддерживает выборку владельца в порядке курсорной пагинации. Время проекта хранится с точностью до миллисекунд, чтобы курсор точно соответствовал значениям JavaScript `Date`.

```mermaid
erDiagram
  projects ||--o{ monitors : "project_id"
  projects {
    uuid id PK
    uuid owner_id
    text name
    timestamptz created_at
    timestamptz updated_at
  }
  monitors {
    uuid id PK
    uuid project_id FK
    text name
    text url
    text method
    int interval_seconds
    int timeout_seconds
    int_array expected_status_codes
    jsonb headers
    text body
    text keyword
    boolean enabled
    timestamptz created_at
    timestamptz updated_at
  }
```

`projects.monitors` каскадно удаляется вместе с проектом. Индекс `(project_id, created_at, id)` поддерживает пагинацию; время хранится с точностью до миллисекунд. Проверки конфигурации выполняются API через общие контракты, а не ограничениями БД. Секреты в заголовках и теле хранятся без шифрования на уровне приложения; см. [безопасность](SECURITY.md).

При удалении проекта API блокирует проект и его мониторы, фиксирует каскадное удаление и затем публикует события с идентификаторами удалённых мониторов. Изменения настроек публикуются со снимком данных; отдельной таблицы событий нет. Ограничения доставки описаны в [событиях](EVENTS.md).

## Monitoring

`monitoring.check_results` содержит `monitor_id`, `checked_at`, статус, причину, HTTP-код, длительности DNS, TCP, TLS, TTFB и всей проверки в миллисекундах, а также краткую категорию ошибки. Первичный ключ `(monitor_id, checked_at)` обеспечивает идемпотентность и совместим с будущей партицией по времени. Ссылок и внешних ключей на другие схемы нет.

`monitoring.monitor_state` содержит идентификаторы монитора, проекта и владельца, последний статус, время и длительность проверки. Первичный ключ — `monitor_id`, индекс — `(owner_id, project_id)`. Обновление не позволяет старому результату перезаписать новый. `monitoring.deleted_monitors` хранит идентификаторы удалённых мониторов: общая транзакционная advisory-блокировка и запись об удалении предотвращают восстановление состояния выполняющимися задачами. Записи об удалении и история проверок автоматически не очищаются. Гарантия удаления зависит от доставки внутрипроцессного события; её ограничения описаны в [событиях](EVENTS.md).

## Соглашения для моделей

- У каждой модели обязателен `@@schema("<схема>")`.
- Таблицы и колонки в `snake_case` через `@@map` и `@map`; имена моделей и полей в Prisma — в `PascalCase` и `camelCase`.
- Идентификаторы — UUID (`String @id @db.Uuid`).
- Время — `DateTime @db.Timestamptz`.
- Между схемами нет внешних ключей и JOIN: ссылки на сущности других модулей хранятся как идентификаторы без `@relation`.

## Команды

Команды запускаются из корня и читают `DATABASE_URL` из корневого `.env` через `packages/db/prisma.config.ts`.

| Команда            | Назначение                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `pnpm db:generate` | Генерация клиента в `packages/db/src/generated`; выполняется автоматически перед `build`, `lint` и `typecheck` |
| `pnpm db:migrate`  | `prisma migrate dev`: создание миграции по изменениям схемы и применение к локальной базе                      |
| `pnpm db:deploy`   | `prisma migrate deploy`: применение готовых миграций без диалогов                                              |

Миграция для схем без моделей создана вручную в `packages/db/prisma/migrations`; остальные миграции генерирует `pnpm db:migrate`. Для изменений, которые Prisma не выводит из схемы, используйте `pnpm db:migrate --create-only` и правьте SQL до применения.

## Клиент

Пакет `@veylance/db` экспортирует `PrismaClient`, типы сгенерированного клиента, список схем `DATABASE_SCHEMAS` и фабрику `createPrismaClient({ connectionString })`. Клиент работает через драйвер `pg` и адаптер `@prisma/adapter-pg`. Сырые запросы по умолчанию выполняются в схеме `public`, запросы через модели — в схеме модели.
