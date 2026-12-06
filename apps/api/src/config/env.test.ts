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
  it('accepts exact origins and rejects wildcards or paths', () => {
    const required = {
      DATABASE_URL: 'postgresql://localhost/db',
      REDIS_URL: 'redis://localhost',
      JWT_PRIVATE_KEY: 'test',
      JWT_KID: 'test',
    };
    expect(
      parseEnv({
        ...required,
        CORS_ORIGINS: 'https://example.com, http://localhost:3000',
      }).CORS_ORIGINS,
    ).toEqual(['https://example.com', 'http://localhost:3000']);
    for (const origin of [
      '*',
      'https://*.example.com',
      'https://example.com/path',
    ]) {
      expect(() => parseEnv({ ...required, CORS_ORIGINS: origin })).toThrow(
        /CORS_ORIGINS/,
      );
    }
    expect(() => parseEnv({ ...required, TRUST_PROXY_HOPS: '-1' })).toThrow(
      /TRUST_PROXY_HOPS/,
    );
    expect(() => parseEnv({ ...required, SWAGGER_ENABLED: 'yes' })).toThrow(
      /SWAGGER_ENABLED/,
    );
  });
});
