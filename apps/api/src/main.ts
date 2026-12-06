import 'reflect-metadata';
import { Module, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  correlationMiddleware,
  createLogger,
  createNestLogger,
} from '@veylance/observability';
import { loadEnv } from './config/env.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { AccessTokenModule } from './common/access-token.js';
import { ZodValidationPipe } from './common/zod-validation.pipe.js';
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
    ],
  })
  class AppModule {}

  const app = await NestFactory.create(AppModule, {
    logger: createNestLogger(logger),
  });
  app.use(correlationMiddleware(logger));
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
