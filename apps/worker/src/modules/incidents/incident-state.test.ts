import { describe, expect, it } from 'vitest';
import { incidentAction } from './incident-state.js';

describe('incident state machine', () => {
  it.each([
    [false, 'down', 'open'],
    [false, 'up', 'none'],
    [false, 'degraded', 'none'],
    [true, 'down', 'none'],
    [true, 'up', 'resolve'],
    [true, 'degraded', 'resolve'],
  ] as const)('maps open=%s and %s to %s', (open, status, expected) => {
    expect(incidentAction(open, status)).toBe(expected);
  });

  it.each([
    [
      ['down', 'up', 'down', 'up'],
      ['open', 'resolve', 'open', 'resolve'],
    ],
    [
      ['down', 'down', 'down'],
      ['open', 'none', 'none'],
    ],
  ] as const)('handles a sequence', (statuses, expected) => {
    let open = false;
    const actions = statuses.map((status) => {
      const action = incidentAction(open, status);
      if (action === 'open') open = true;
      if (action === 'resolve') open = false;
      return action;
    });
    expect(actions).toEqual(expected);
  });
});
