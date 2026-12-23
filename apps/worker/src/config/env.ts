import { config } from 'dotenv';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const schema = z
  .object({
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
    WORKER_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    TELEGRAM_BOT_TOKEN: z
      .string()
      .regex(/^[A-Za-z0-9_:-]*$/)
      .default(''),
    TELEGRAM_API_BASE_URL: z
      .url()
      .refine((value) => {
        if (!URL.canParse(value)) return false;
        const url = new URL(value);
        return (
          ['http:', 'https:'].includes(url.protocol) && url.origin === value
        );
      }, 'Must be an HTTP(S) origin')
      .default('https://api.telegram.org'),
    SMTP_HOST: z.string().trim().min(1).default('127.0.0.1'),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
    SMTP_FROM: z.email().default('notifications@veylance.test'),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    NOTIFICATION_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
    NOTIFICATION_BACKOFF_MS: z.coerce
      .number()
      .int()
      .min(1)
      .max(3600000)
      .default(1000),
    NOTIFICATION_BACKOFF_JITTER: z.coerce.number().min(0).max(1).default(0.5),
    CHECK_CONCURRENCY: z.coerce.number().int().positive().default(10),
    CHECK_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
    CHECK_RATE_LIMIT_DURATION_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(1000),
    CHECK_DEGRADED_THRESHOLD_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(2000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    SSRF_ALLOWED_HOSTS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((host) => host.trim())
          .filter(Boolean),
      )
      .refine(
        (hosts) =>
          hosts.every((host) => {
            if (!URL.canParse(`http://${host}`)) return false;
            const url = new URL(`http://${host}`);
            const hostname = url.hostname.startsWith('[')
              ? url.hostname.slice(1, -1)
              : url.hostname.replace(/\.$/, '');
            const validHostname =
              isIP(hostname) !== 0 ||
              (hostname.length <= 253 &&
                hostname
                  .split('.')
                  .every((label) =>
                    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
                  ));
            return (
              validHostname &&
              !url.username &&
              !url.password &&
              !url.port &&
              url.pathname === '/' &&
              !url.search &&
              !url.hash &&
              !host.includes('/') &&
              !host.includes('?') &&
              !host.includes('#') &&
              !host.includes('@') &&
              !host.includes('\\') &&
              (host.startsWith('[') ? host.endsWith(']') : !host.includes(':'))
            );
          }),
        'Must contain exact hostnames or IP literals without ports',
      )
      .transform((hosts) =>
        hosts.map((host) => new URL(`http://${host}`).hostname),
      ),
  })
  .refine((env) => Boolean(env.SMTP_USER) === Boolean(env.SMTP_PASSWORD), {
    path: ['SMTP_USER'],
    message: 'SMTP_USER and SMTP_PASSWORD must be set together',
  })
  .refine(
    (env) => {
      if (!URL.canParse(env.TELEGRAM_API_BASE_URL)) return false;
      const url = new URL(env.TELEGRAM_API_BASE_URL);
      return (
        url.protocol === 'https:' ||
        (env.NODE_ENV !== 'production' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      );
    },
    {
      path: ['TELEGRAM_API_BASE_URL'],
      message: 'Must use HTTPS except for a local test server',
    },
  )
  .refine(
    (env) =>
      env.NODE_ENV !== 'production' || env.SSRF_ALLOWED_HOSTS.length === 0,
    { path: ['SSRF_ALLOWED_HOSTS'], message: 'Must be empty in production' },
  );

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
