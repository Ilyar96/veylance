import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createLogger, createNestLogger } from '@veylance/observability';
import { loadEnv } from './config/env.js';
import { ChecksModule } from './modules/checks/checks.module.js';
import { IncidentsModule } from './modules/incidents/incidents.module.js';
import {
  OperationsModule,
  OperationsService,
  SERVICE,
} from './modules/operations/operations.module.js';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  @Module({
    imports: [
      OperationsModule.configure(env, logger),
      ChecksModule.configure(env, logger),
      IncidentsModule.configure(env, logger),
    ],
  })
  class AppModule {}

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: createNestLogger(logger),
  });
  let stopping = false;
  const startShutdownDeadline = () => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => {
      logger.fatal('Worker shutdown deadline exceeded');
      process.exit(1);
    }, 320_000).unref();
  };
  process.once('SIGTERM', startShutdownDeadline);
  process.once('SIGINT', startShutdownDeadline);
  app.enableShutdownHooks();
  try {
    await app.get<OperationsService>(SERVICE).listen(env.WORKER_PORT);
  } catch (error) {
    await app.close();
    throw error;
  }
  logger.info({ port: env.WORKER_PORT }, 'Worker listening');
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
