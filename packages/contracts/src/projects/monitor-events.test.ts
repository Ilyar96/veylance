import { describe, expect, it } from 'vitest';
import { EVENT_NAMES } from '../registry/events.js';
import { MonitorEventSchema } from './monitor-events.js';

const id = '550e8400-e29b-41d4-a716-446655440000';
const envelope = {
  eventId: id,
  version: 1,
  occurredAt: '2026-01-01T00:00:00.000Z',
  correlationId: 'request-id',
};
const monitor = {
  id,
  projectId: id,
  name: 'Site',
  url: 'https://example.com',
  method: 'GET',
  intervalSeconds: 30,
  timeoutSeconds: 10,
  expectedStatusCodes: [200],
  headers: { authorization: 'secret' },
  body: null,
  keyword: null,
  enabled: true,
  createdAt: envelope.occurredAt,
  updatedAt: envelope.occurredAt,
};

describe('monitor event contract', () => {
  it('requires a complete snapshot for created and updated events', () => {
    for (const type of [
      EVENT_NAMES.MONITOR_CREATED,
      EVENT_NAMES.MONITOR_UPDATED,
    ]) {
      const event = { ...envelope, type, payload: { ownerId: id, monitor } };
      expect(MonitorEventSchema.safeParse(event).success).toBe(true);
      expect(
        MonitorEventSchema.safeParse({
          ...event,
          payload: { ownerId: id, monitor: { ...monitor, headers: undefined } },
        }).success,
      ).toBe(false);
    }
  });

  it('requires identifiers for deleted events and rejects unknown versions', () => {
    const event = {
      ...envelope,
      type: EVENT_NAMES.MONITOR_DELETED,
      payload: { ownerId: id, projectId: id, monitorId: id },
    };
    expect(MonitorEventSchema.safeParse(event).success).toBe(true);
    expect(MonitorEventSchema.safeParse({ ...event, version: 2 }).success).toBe(
      false,
    );
    expect(
      MonitorEventSchema.safeParse({ ...event, payload: { ownerId: id } })
        .success,
    ).toBe(false);
  });
});
