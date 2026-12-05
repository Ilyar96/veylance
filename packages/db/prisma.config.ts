import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Переменные читаются из корневого .env монорепозитория: Prisma 7 не загружает .env сама.
loadEnv({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Пустая строка позволяет выполнять `prisma generate` без доступа к базе.
    url: process.env.DATABASE_URL ?? '',
  },
});
