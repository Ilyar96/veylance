import { describe, expect, it } from 'vitest';
import type { CurrentMonitorStatus, Monitor } from '@veylance/contracts';
import { combineMonitors, formatDuration } from './model';

const monitor: Monitor = {
  id: '00000000-0000-4000-8000-000000000001',
  projectId: '00000000-0000-4000-8000-000000000002',
  name: 'API',
  url: 'https://example.com',
  enabled: true,
  method: 'GET',
  intervalSeconds: 60,
  timeoutSeconds: 10,
  expectedStatusCodes: [200],
  headers: {},
  body: null,
  keyword: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};
const latest: CurrentMonitorStatus = {
  monitorId: monitor.id,
  status: 'down',
  reason: 'timeout',
  checkedAt: '2026-01-02T00:00:00Z',
  duration: 123,
};

describe('combineMonitors', () => {
  it('joins statuses by id and marks monitors without a status as pending', () => {
    const other = { ...monitor, id: '00000000-0000-4000-8000-000000000003' };
    expect(combineMonitors([other, monitor], [latest])).toEqual([
      { monitor: other, latest: undefined, status: 'pending' },
      { monitor, latest, status: 'down' },
    ]);
  });

  it('shows paused instead of a previous result without losing its details', () => {
    const paused = { ...monitor, enabled: false };
    expect(combineMonitors([paused], [latest])).toEqual([
      { monitor: paused, latest, status: 'paused' },
    ]);
  });
});

describe('formatDuration', () => {
  it('rounds fractional milliseconds for display', () => {
    expect(formatDuration(1.018437999999915)).toBe('1,02 мс');
    expect(formatDuration(1.999)).toBe('2 мс');
  });

  it('distinguishes zero from a missing timing', () => {
    expect(formatDuration(0)).toBe('0 мс');
    expect(formatDuration(null)).toBe('—');
  });
});
