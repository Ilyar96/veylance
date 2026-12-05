-- Схемы модулей. Prisma не создаёт схемы без моделей, поэтому они создаются явно.
CREATE SCHEMA IF NOT EXISTS "auth";
CREATE SCHEMA IF NOT EXISTS "projects";
CREATE SCHEMA IF NOT EXISTS "monitoring";
CREATE SCHEMA IF NOT EXISTS "incidents";
CREATE SCHEMA IF NOT EXISTS "notifications";
