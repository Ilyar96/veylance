import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z
    .url()
    .refine(
      (value) =>
        URL.canParse(value) &&
        ['postgres:', 'postgresql:'].includes(new URL(value).protocol),
      'Must be a PostgreSQL URL',
    ),
  REDIS_URL: z
    .url()
    .refine(
      (value) =>
        URL.canParse(value) &&
        ['redis:', 'rediss:'].includes(new URL(value).protocol),
      'Must be a Redis URL',
    ),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  JWT_PRIVATE_KEY: z.string().min(1),
  JWT_KID: z.string().min(1),
  JWT_ISSUER: z.string().min(1).default('veylance'),
  JWT_AUDIENCE: z.string().min(1).default('veylance-api'),
  REFRESH_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(31536000)
    .default(2592000),
});

export type Env = z.infer<typeof schema>;

export function parseEnv(input: Record<string, string | undefined>): Env {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error(
      `Invalid environment:\n${result.error.issues.map((issue) => `- ${issue.path.join('.')}: ${issue.message}`).join('\n')}`,
    );
  }
  return result.data;
}

export function loadEnv(): Env {
  config({
    path: fileURLToPath(new URL('../../../../.env', import.meta.url)),
    quiet: true,
  });
  return parseEnv(process.env);
}
