import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  ping: vi.fn(),
  end: vi.fn(),
  disconnect: vi.fn(),
}));

vi.mock('pg', () => ({
  default: {
    Pool: class {
      query = mocks.query;
      end = mocks.end;
      on() {}
    },
  },
}));
vi.mock('ioredis', () => ({
  Redis: class {
    ping = mocks.ping;
    disconnect = mocks.disconnect;
    on() {}
  },
}));

import { HealthChecks } from './health.js';
import { createLogger } from './logger.js';

describe('dependency health', () => {
  beforeEach(() => {
    mocks.query.mockReset().mockResolvedValue({});
    mocks.ping.mockReset().mockResolvedValue('PONG');
    mocks.end.mockReset().mockResolvedValue(undefined);
  });

  it('reports Redis failure and recovery without hiding the postgres status', async () => {
    const checks = new HealthChecks(
      'postgresql://localhost/db',
      'redis://localhost',
      createLogger('silent'),
    );
    expect(await checks.check()).toEqual({
      status: 'ok',
      checks: { postgres: 'ok', redis: 'ok' },
    });
    mocks.ping.mockRejectedValueOnce(new Error('unavailable'));
    expect(await checks.check()).toEqual({
      status: 'error',
      checks: { postgres: 'ok', redis: 'error' },
    });
    expect(await checks.check()).toEqual({
      status: 'ok',
      checks: { postgres: 'ok', redis: 'ok' },
    });
    await checks.close();
  });

  it('reports postgres failures independently', async () => {
    mocks.query.mockRejectedValueOnce(new Error('unavailable'));
    const checks = new HealthChecks(
      'postgresql://localhost/db',
      'redis://localhost',
      createLogger('silent'),
    );
    expect(await checks.check()).toEqual({
      status: 'error',
      checks: { postgres: 'error', redis: 'ok' },
    });
    await checks.close();
  });
});
