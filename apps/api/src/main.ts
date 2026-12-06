import 'reflect-metadata';
import { Module, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { ThrottlerModule } from '@nestjs/throttler';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import {
  correlationMiddleware,
  createLogger,
  createNestLogger,
} from '@veylance/observability';
import { loadEnv } from './config/env.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { AccessTokenModule } from './common/access-token.js';
import { ZodValidationPipe } from './common/zod-validation.pipe.js';
import { RateLimitGuard, rateLimitOptions } from './common/rate-limit.js';
import { configureHttpSecurity } from './common/http-security.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { OperationsModule } from './modules/operations/operations.module.js';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  @Module({
    imports: [
      AccessTokenModule.configure(env),
      OperationsModule.configure(env, logger),
      AuthModule.configure(env, logger),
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
  app.use(correlationMiddleware(logger));
  configureHttpSecurity(app, env);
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
  app.enableShutdownHooks();
  try {
    await app.listen(env.API_PORT);
  } catch (error) {
    await app.close();
    throw error;
  }
  logger.info({ port: env.API_PORT }, 'API listening');
}

bootstrap().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      level: 'fatal',
      message: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exitCode = 1;
});
