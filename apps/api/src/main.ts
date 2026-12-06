import { createLogger } from '@veylance/observability';
import { loadEnv } from './config/env.js';
import { createApp } from './app.js';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const app = await createApp(env, logger);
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
