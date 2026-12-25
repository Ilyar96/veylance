import { describe, expect, it } from 'vitest';
import { ProjectSubscriptionSchema, RealtimeEventSchema } from './realtime.js';

const id = '550e8400-e29b-41d4-a716-446655440000';
const checkedAt = '2026-01-01T00:00:00.000Z';

describe('realtime contracts', () => {
  it('accepts only a valid project subscription', () => {
    expect(ProjectSubscriptionSchema.safeParse({ projectId: id }).success).toBe(
      true,
    );
    expect(
      ProjectSubscriptionSchema.safeParse({ projectId: 'other' }).success,
    ).toBe(false);
    expect(
      ProjectSubscriptionSchema.safeParse({ projectId: id, ownerId: id })
        .success,
    ).toBe(false);
  });

  it('validates check and incident messages with their existing contracts', () => {
    const check = {
      type: 'check.completed',
      monitorId: id,
      projectId: id,
      ownerId: id,
      monitorName: 'Site',
      monitorUrl: 'https://example.com',
      checkedAt,
      status: 'up',
      reason: null,
      statusCode: 200,
      duration: 10,
      correlationId: 'request',
    };
    const incident = {
      type: 'incident.opened',
      incidentId: id,
      monitorId: id,
      projectId: id,
      ownerId: id,
      monitorName: 'Site',
      monitorUrl: 'https://example.com',
      reason: 'timeout',
      startedAt: checkedAt,
      resolvedAt: null,
      duration: null,
      correlationId: 'request',
    };
    expect(RealtimeEventSchema.safeParse(check).success).toBe(true);
    expect(RealtimeEventSchema.safeParse(incident).success).toBe(true);
    expect(
      RealtimeEventSchema.safeParse({
        ...incident,
        type: 'incident.resolved',
        resolvedAt: checkedAt,
        duration: 0,
      }).success,
    ).toBe(true);
    expect(
      RealtimeEventSchema.safeParse({ ...incident, type: 'incident.resolved' })
        .success,
    ).toBe(false);
    expect(
      RealtimeEventSchema.safeParse({ ...check, projectId: 'bad' }).success,
    ).toBe(false);
  });
});
