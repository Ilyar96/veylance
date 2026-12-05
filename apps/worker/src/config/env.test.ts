import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

describe('worker environment', () => {
  it('parses valid settings and defaults', () => {
    expect(
      parseEnv({
        DATABASE_URL: 'postgresql://localhost/db',
        REDIS_URL: 'redis://localhost',
      }),
    ).toMatchObject({ WORKER_PORT: 3001, LOG_LEVEL: 'info' });
  });
  it('lists invalid settings', () => {
    expect(() =>
      parseEnv({ REDIS_URL: 'https://localhost', WORKER_PORT: '0' }),
    ).toThrow(/DATABASE_URL[\s\S]*REDIS_URL[\s\S]*WORKER_PORT/);
  });
  it('reports an empty database URL as a validation error', () => {
    expect(() =>
      parseEnv({ DATABASE_URL: '', REDIS_URL: 'redis://localhost' }),
    ).toThrow(/DATABASE_URL/);
  });
});
