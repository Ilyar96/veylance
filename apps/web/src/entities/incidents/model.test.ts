import type { Incident } from '@veylance/contracts';
import { describe, expect, it } from 'vitest';
import {
  formatIncidentDuration,
  incidentDurationMs,
  incidentState,
  sortTimeline,
} from './model';

const base: Incident = {
  id: '11111111-1111-4111-8111-111111111111',
  monitorId: '22222222-2222-4222-8222-222222222222',
  projectId: '33333333-3333-4333-8333-333333333333',
  monitorName: 'Сайт',
  monitorUrl: 'https://example.com',
  reason: 'status',
  startedAt: '2026-01-01T00:00:00.000Z',
  resolvedAt: null,
  acknowledgedAt: null,
  acknowledgedBy: null,
};

describe('incident model', () => {
  it('measures an open incident up to now and a closed one to its end', () => {
    const now = Date.parse('2026-01-01T00:01:05.000Z');
    expect(incidentDurationMs(base, now)).toBe(65_000);
    expect(
      incidentDurationMs(
        { ...base, resolvedAt: '2026-01-01T00:00:10.000Z' },
        now,
      ),
    ).toBe(10_000);
  });

  it('formats durations in the two largest units', () => {
    expect(formatIncidentDuration(9_000)).toBe('9 с');
    expect(formatIncidentDuration(65_000)).toBe('1 мин 5 с');
    expect(formatIncidentDuration(3_900_000)).toBe('1 ч 5 мин');
    expect(formatIncidentDuration(90_000_000)).toBe('1 д 1 ч');
  });

  it('derives state with closed taking priority over acknowledged', () => {
    expect(incidentState(base)).toBe('open');
    expect(
      incidentState({ ...base, acknowledgedAt: '2026-01-01T00:00:05.000Z' }),
    ).toBe('acknowledged');
    expect(
      incidentState({
        ...base,
        acknowledgedAt: '2026-01-01T00:00:05.000Z',
        resolvedAt: '2026-01-01T00:00:10.000Z',
      }),
    ).toBe('closed');
  });

  it('sorts the timeline chronologically', () => {
    const events = [
      {
        id: 'b',
        incidentId: base.id,
        type: 'incident.resolved' as const,
        createdAt: '2026-01-01T00:00:10.000Z',
        authorId: null,
      },
      {
        id: 'a',
        incidentId: base.id,
        type: 'incident.opened' as const,
        createdAt: '2026-01-01T00:00:00.000Z',
        authorId: null,
      },
    ];
    expect(sortTimeline(events).map((event) => event.id)).toEqual(['a', 'b']);
  });
});
