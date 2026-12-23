import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

describe('worker environment', () => {
  it('only accepts secure Telegram origins or local non-production test servers', () => {
    const base = {
      DATABASE_URL: 'postgresql://localhost/db',
      REDIS_URL: 'redis://localhost',
    };
    expect(parseEnv(base).TELEGRAM_API_BASE_URL).toBe(
      'https://api.telegram.org',
    );
    expect(
      parseEnv({ ...base, TELEGRAM_API_BASE_URL: 'http://127.0.0.1:1234' })
        .TELEGRAM_API_BASE_URL,
    ).toBe('http://127.0.0.1:1234');
    for (const url of [
      'invalid',
      'http://example.com',
      'https://example.com/path',
    ]) {
      expect(() => parseEnv({ ...base, TELEGRAM_API_BASE_URL: url })).toThrow(
        /TELEGRAM_API_BASE_URL/,
      );
    }
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: 'production',
        TELEGRAM_API_BASE_URL: 'http://127.0.0.1:1234',
      }),
    ).toThrow(/TELEGRAM_API_BASE_URL/);
  });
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
  it('validates the degraded threshold', () => {
    const base = {
      DATABASE_URL: 'postgresql://localhost/db',
      REDIS_URL: 'redis://localhost',
    };
    expect(parseEnv(base).CHECK_DEGRADED_THRESHOLD_MS).toBe(2000);
    expect(
      parseEnv({ ...base, CHECK_DEGRADED_THRESHOLD_MS: '50' })
        .CHECK_DEGRADED_THRESHOLD_MS,
    ).toBe(50);
    expect(() =>
      parseEnv({ ...base, CHECK_DEGRADED_THRESHOLD_MS: '0' }),
    ).toThrow(/CHECK_DEGRADED_THRESHOLD_MS/);
  });
  it('validates concurrency and the global rate limit', () => {
    const base = {
      DATABASE_URL: 'postgresql://localhost/db',
      REDIS_URL: 'redis://localhost',
    };
    expect(parseEnv(base)).toMatchObject({
      CHECK_CONCURRENCY: 10,
      CHECK_RATE_LIMIT_MAX: 100,
      CHECK_RATE_LIMIT_DURATION_MS: 1000,
    });
    for (const key of [
      'CHECK_CONCURRENCY',
      'CHECK_RATE_LIMIT_MAX',
      'CHECK_RATE_LIMIT_DURATION_MS',
    ]) {
      expect(() => parseEnv({ ...base, [key]: '0' })).toThrow(key);
    }
  });
  it('validates notification retry settings', () => {
    const base = {
      DATABASE_URL: 'postgresql://localhost/db',
      REDIS_URL: 'redis://localhost',
    };
    expect(parseEnv(base)).toMatchObject({
      NOTIFICATION_ATTEMPTS: 5,
      NOTIFICATION_BACKOFF_MS: 1000,
      NOTIFICATION_BACKOFF_JITTER: 0.5,
    });
    for (const [key, value] of [
      ['NOTIFICATION_ATTEMPTS', '0'],
      ['NOTIFICATION_BACKOFF_MS', '0'],
      ['NOTIFICATION_BACKOFF_JITTER', '1.1'],
    ] as const) {
      expect(() => parseEnv({ ...base, [key]: value })).toThrow(key);
    }
  });
  it('accepts normalized exact exceptions only outside production', () => {
    const base = {
      DATABASE_URL: 'postgresql://localhost/db',
      REDIS_URL: 'redis://localhost',
    };
    expect(
      parseEnv({
        ...base,
        NODE_ENV: 'test',
        SSRF_ALLOWED_HOSTS: ' Mock-Target, 127.1, [::1] ',
      }).SSRF_ALLOWED_HOSTS,
    ).toEqual(['mock-target', '127.0.0.1', '[::1]']);
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: 'production',
        SSRF_ALLOWED_HOSTS: 'mock-target',
      }),
    ).toThrow(/SSRF_ALLOWED_HOSTS/);
    for (const host of [
      '*.example.com',
      'example.com:80',
      'example.com/path',
      'user@example.com',
    ]) {
      expect(() => parseEnv({ ...base, SSRF_ALLOWED_HOSTS: host })).toThrow(
        /SSRF_ALLOWED_HOSTS/,
      );
    }
    expect(
      parseEnv({ ...base, NODE_ENV: 'production' }).SSRF_ALLOWED_HOSTS,
    ).toEqual([]);
  });
});
