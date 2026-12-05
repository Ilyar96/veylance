import { Redis } from 'ioredis';
import pg from 'pg';
import type { Logger } from 'pino';

export interface HealthResult {
  status: 'ok' | 'error';
  checks: { postgres: 'ok' | 'error'; redis: 'ok' | 'error' };
}

export class HealthChecks {
  private readonly postgres: pg.Pool;
  private readonly redis: Redis;

  constructor(
    databaseUrl: string,
    redisUrl: string,
    private readonly logger: Logger,
  ) {
    this.postgres = new pg.Pool({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 2000,
      query_timeout: 2000,
    });
    this.postgres.on('error', () =>
      this.logger.error('Postgres connection error'),
    );
    this.redis = new Redis(redisUrl, {
      connectTimeout: 2000,
      commandTimeout: 2000,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    });
    this.redis.on('error', () => this.logger.error('Redis connection error'));
  }

  async check(): Promise<HealthResult> {
    const check = async (
      name: string,
      operation: () => Promise<unknown>,
    ): Promise<'ok' | 'error'> => {
      try {
        await operation();
        return 'ok';
      } catch {
        this.logger.warn({ dependency: name }, 'Health check failed');
        return 'error';
      }
    };
    const [postgres, redis] = await Promise.all([
      check('postgres', () => this.postgres.query('SELECT 1')),
      check('redis', () => this.redis.ping()),
    ]);
    return {
      status: postgres === 'ok' && redis === 'ok' ? 'ok' : 'error',
      checks: { postgres, redis },
    };
  }

  async close(): Promise<void> {
    this.redis.disconnect();
    await this.postgres.end();
  }
}
