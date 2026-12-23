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
  TELEGRAM_BOT_TOKEN: z
    .string()
    .regex(/^[A-Za-z0-9_:-]*$/)
    .default(''),
  TELEGRAM_BOT_USERNAME: z
    .string()
    .regex(/^$|^[A-Za-z0-9_]{5,32}$/)
    .default(''),
  NOTIFICATION_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
  NOTIFICATION_BACKOFF_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(3600000)
    .default(1000),
  NOTIFICATION_BACKOFF_JITTER: z.coerce.number().min(0).max(1).default(0.5),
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
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .refine(
      (origins) =>
        origins.every((origin) => {
          if (origin.includes('*') || !URL.canParse(origin)) return false;
          const url = new URL(origin);
          return (
            ['http:', 'https:'].includes(url.protocol) && url.origin === origin
          );
        }),
      'Must contain exact HTTP(S) origins without wildcards',
    ),
  SWAGGER_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  BULL_BOARD_USER: z.string().default(''),
  BULL_BOARD_PASSWORD: z.string().default(''),
  RATE_LIMIT_TTL_SECONDS: z.coerce.number().int().min(1).max(86400).default(60),
  RATE_LIMIT_GLOBAL: z.coerce.number().int().min(1).max(100000).default(300),
  MONITOR_LIMIT_PER_USER: z.coerce
    .number()
    .int()
    .min(1)
    .max(100000)
    .default(100),
  RATE_LIMIT_AUTH_IP: z.coerce.number().int().min(1).max(100000).default(10),
  RATE_LIMIT_LOGIN_EMAIL: z.coerce
    .number()
    .int()
    .min(1)
    .max(100000)
    .default(10),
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
