import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Logger } from 'pino';

const storage = new AsyncLocalStorage<string>();

export function correlationId(): string | undefined {
  return storage.getStore();
}

export function withCorrelationId<T>(id: string, callback: () => T): T {
  return storage.run(id, callback);
}

export function withJobCorrelation<T extends object>(
  data: T,
): T & { correlationId: string } {
  return { ...data, correlationId: correlationId() ?? randomUUID() };
}

export function runWithJobCorrelation<T>(
  data: { correlationId: string },
  callback: () => T,
): T {
  if (!data.correlationId.trim())
    throw new Error('Job correlationId must not be empty');
  return withCorrelationId(data.correlationId, callback);
}

export function correlationMiddleware(logger: Logger) {
  return (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): void => {
    const header = req.headers['x-correlation-id'];
    const id =
      typeof header === 'string' && header.trim() ? header : randomUUID();
    res.setHeader('x-correlation-id', id);
    withCorrelationId(id, () => {
      res.on('finish', () => {
        withCorrelationId(id, () =>
          logger.info(
            {
              method: req.method,
              path: req.url?.split('?')[0],
              statusCode: res.statusCode,
            },
            'HTTP request',
          ),
        );
      });
      next();
    });
  };
}
