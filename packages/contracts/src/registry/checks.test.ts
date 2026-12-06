import { describe, expect, it } from 'vitest';
import { CheckJobSchema } from './checks.js';

describe('check job contract', () => {
  it('requires a complete consistent monitor snapshot and correlation', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000';
    const job = {
      monitor: {
        id,
        projectId: id,
        name: 'Site',
        url: 'https://example.com',
        method: 'GET',
        intervalSeconds: 30,
        timeoutSeconds: 10,
        expectedStatusCodes: [200],
        headers: {},
        body: null,
        keyword: null,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      projectId: id,
      ownerId: id,
      correlationId: 'correlation',
      isRecheck: false,
    };
    expect(CheckJobSchema.safeParse(job).success).toBe(true);
    expect(
      CheckJobSchema.safeParse({ ...job, correlationId: '' }).success,
    ).toBe(false);
    expect(
      CheckJobSchema.safeParse({ ...job, isRecheck: undefined }).success,
    ).toBe(false);
    expect(CheckJobSchema.safeParse({ ...job, isRecheck: true }).success).toBe(
      false,
    );
    const confirmation = { checkedAt: job.monitor.createdAt, attempt: 1 };
    expect(
      CheckJobSchema.safeParse({ ...job, isRecheck: true, confirmation })
        .success,
    ).toBe(true);
    expect(CheckJobSchema.safeParse({ ...job, confirmation }).success).toBe(
      false,
    );
    expect(
      CheckJobSchema.safeParse({
        ...job,
        isRecheck: true,
        confirmation: { ...confirmation, attempt: 3 },
      }).success,
    ).toBe(false);
    expect(
      CheckJobSchema.safeParse({
        ...job,
        projectId: '550e8400-e29b-41d4-a716-446655440001',
      }).success,
    ).toBe(false);
  });
});
