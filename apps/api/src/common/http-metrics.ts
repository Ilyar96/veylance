import type { Request, Response, NextFunction } from 'express';
import type { createHttpDurationHistogram } from '@veylance/observability';

const methods = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);

export function httpMetricsMiddleware(
  histogram: ReturnType<typeof createHttpDurationHistogram>,
) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const stop = histogram.startTimer();
    response.once('finish', () => {
      const route: unknown = request.route;
      const path =
        typeof route === 'object' && route !== null && 'path' in route
          ? route.path
          : undefined;
      stop({
        method: methods.has(request.method) ? request.method : 'OTHER',
        route: typeof path === 'string' ? path : 'unmatched',
        status_code: String(response.statusCode),
      });
    });
    next();
  };
}
