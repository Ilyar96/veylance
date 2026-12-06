import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

describe('API environment', () => {
  it('parses valid settings and defaults', () => {
    expect(
      parseEnv({
        DATABASE_URL: 'postgresql://localhost/db',
        REDIS_URL: 'redis://localhost',
        JWT_PRIVATE_KEY: 'test',
        JWT_KID: 'test',
      }),
    ).toMatchObject({ API_PORT: 3000, LOG_LEVEL: 'info' });
  });
  it('lists invalid settings', () => {
    expect(() =>
      parseEnv({ REDIS_URL: 'https://localhost', API_PORT: '0' }),
    ).toThrow(/DATABASE_URL[\s\S]*REDIS_URL[\s\S]*API_PORT/);
  });
  it('reports an empty database URL as a validation error', () => {
    expect(() =>
      parseEnv({ DATABASE_URL: '', REDIS_URL: 'redis://localhost' }),
    ).toThrow(/DATABASE_URL/);
  });
});
