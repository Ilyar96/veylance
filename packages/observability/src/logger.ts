import { pino, type DestinationStream, type Logger } from 'pino';
import { correlationId } from './correlation.js';

const sensitiveFields = new Set([
  'authorization',
  'cookie',
  'setcookie',
  'password',
  'token',
  'accesstoken',
  'refreshtoken',
]);

function redactObject(
  object: Record<string, unknown>,
  seen: WeakSet<object>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(object).map(([key, value]) => [
      key,
      sensitiveFields.has(key.toLowerCase().replace(/[-_]/g, ''))
        ? '[Redacted]'
        : redact(value, seen),
    ]),
  );
}

function redact(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (value instanceof Error)
    return redact(pino.stdSerializers.err(value), seen);
  if (Array.isArray(value))
    return value.map((item: unknown) => redact(item, seen));
  if (value instanceof Date) return value.toJSON();
  return redactObject(Object.fromEntries(Object.entries(value)), seen);
}

export function createLogger(
  level: string,
  destination?: DestinationStream,
): Logger {
  return pino(
    {
      level,
      mixin: () => {
        const id = correlationId();
        return id ? { correlationId: id } : {};
      },
      mixinMergeStrategy: (object, context) => ({ ...object, ...context }),
      formatters: {
        log: (object) => redactObject(object, new WeakSet()),
      },
    },
    destination,
  );
}

export function createNestLogger(logger: Logger) {
  return {
    log: (message: unknown, ...params: unknown[]) =>
      logger.info({ message, params }, 'Nest'),
    error: (message: unknown, ...params: unknown[]) =>
      logger.error({ message, params }, 'Nest'),
    warn: (message: unknown, ...params: unknown[]) =>
      logger.warn({ message, params }, 'Nest'),
    debug: (message: unknown, ...params: unknown[]) =>
      logger.debug({ message, params }, 'Nest'),
    verbose: (message: unknown, ...params: unknown[]) =>
      logger.trace({ message, params }, 'Nest'),
    fatal: (message: unknown, ...params: unknown[]) =>
      logger.fatal({ message, params }, 'Nest'),
  };
}
