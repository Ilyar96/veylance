import 'reflect-metadata';
import { Module, RequestMethod } from '@nestjs/common';
import { NestFactory, APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { ThrottlerModule } from '@nestjs/throttler';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import {
  correlationMiddleware,
  createLogger,
  createMetrics,
  createHttpDurationHistogram,
  createNestLogger,
} from '@veylance/observability';
import type { Env } from './config/env.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { AccessTokenModule } from './common/access-token.js';
import { ZodValidationPipe } from './common/zod-validation.pipe.js';
import { RateLimitGuard, rateLimitOptions } from './common/rate-limit.js';
import { configureHttpSecurity } from './common/http-security.js';
import { EventBusModule } from './common/event-publisher.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { OperationsModule } from './modules/operations/operations.module.js';
import { ProjectsModule } from './modules/projects/projects.module.js';
import { MonitoringModule } from './modules/monitoring/monitoring.module.js';
import { IncidentsModule } from './modules/incidents/incidents.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { CHECKS_QUEUE } from './modules/monitoring/scheduler.service.js';
import { configureBullBoard } from './modules/monitoring/bull-board.js';
import { SocketAdapter } from './common/socket-adapter.js';
import { httpMetricsMiddleware } from './common/http-metrics.js';

export async function createApp(
  env: Env,
  logger: ReturnType<typeof createLogger>,
): Promise<NestExpressApplication> {
  const metrics = createMetrics('api');
  const httpDuration = createHttpDurationHistogram(metrics);
  @Module({
    imports: [
      EventBusModule,
      AccessTokenModule.configure(env),
      OperationsModule.configure(env, logger, metrics),
      AuthModule.configure(env, logger),
      ProjectsModule.configure(env),
      MonitoringModule.configure(env, logger, metrics),
      IncidentsModule.configure(env),
      NotificationsModule.configure(env, logger),
      ThrottlerModule.forRoot({
        ...rateLimitOptions(env),
        storage: new ThrottlerStorageRedisService(env.REDIS_URL, {
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        }),
      }),
    ],
    providers: [{ provide: APP_GUARD, useClass: RateLimitGuard }],
  })
  class AppModule {}

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: createNestLogger(logger),
    bodyParser: false,
  });
  app.useWebSocketAdapter(new SocketAdapter(app, env));
  app.use(httpMetricsMiddleware(httpDuration));
  app.use(correlationMiddleware(logger));
  configureHttpSecurity(app, env);
  configureBullBoard(app, env, app.get(CHECKS_QUEUE));
  app.useGlobalPipes(new ZodValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter(logger));
  app.setGlobalPrefix('api', {
    exclude: [
      { path: 'health', method: RequestMethod.GET },
      { path: 'metrics', method: RequestMethod.GET },
      { path: 'docs', method: RequestMethod.GET },
      { path: '.well-known/jwks.json', method: RequestMethod.GET },
    ],
  });
  if (env.SWAGGER_ENABLED) {
    const config = new DocumentBuilder()
      .setTitle('Veylance API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('docs', app, () =>
      SwaggerModule.createDocument(app, config),
    );
  }
  return app;
}
