import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export * from './generated/prisma/client.js';

/** Схемы PostgreSQL, принадлежащие модулям. */
export const DATABASE_SCHEMAS = [
  'auth',
  'projects',
  'monitoring',
  'incidents',
  'notifications',
] as const;

export type DatabaseSchema = (typeof DATABASE_SCHEMAS)[number];

export interface CreatePrismaClientOptions {
  /** Строка подключения PostgreSQL, например значение `DATABASE_URL`. */
  connectionString: string;
}

/** Создаёт Prisma-клиент с драйвером `pg`. */
export function createPrismaClient(
  options: CreatePrismaClientOptions,
): PrismaClient {
  const adapter = new PrismaPg({ connectionString: options.connectionString });
  return new PrismaClient({ adapter });
}
