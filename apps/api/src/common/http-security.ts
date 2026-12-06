import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Env } from '../config/env.js';

export function configureHttpSecurity(
  app: NestExpressApplication,
  env: Env,
): void {
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(helmet());
  app.enableCors({ origin: env.CORS_ORIGINS, credentials: true });
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '64kb' });
  app.useBodyParser('urlencoded', { limit: '64kb', extended: true });
}
