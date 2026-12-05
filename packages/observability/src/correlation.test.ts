import { describe, expect, it } from 'vitest';
import {
  correlationId,
  runWithJobCorrelation,
  withCorrelationId,
  withJobCorrelation,
} from './correlation.js';

describe('correlation context', () => {
  it('propagates through asynchronous work and a job', async () => {
    const job = await withCorrelationId('request-id', async () => {
      await Promise.resolve();
      return withJobCorrelation({ value: 1 });
    });
    expect(job).toEqual({ value: 1, correlationId: 'request-id' });
    expect(correlationId()).toBeUndefined();
    expect(runWithJobCorrelation(job, correlationId)).toBe('request-id');
  });

  it('creates an id outside a request and rejects an empty job id', () => {
    expect(withJobCorrelation({}).correlationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(() =>
      runWithJobCorrelation({ correlationId: ' ' }, () => {}),
    ).toThrow();
  });
});
