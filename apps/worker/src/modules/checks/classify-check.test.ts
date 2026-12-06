import { describe, expect, it } from 'vitest';
import type { CheckMeasurement, CheckFailureReason } from '@veylance/contracts';
import { classifyCheck } from './classify-check.js';

const timings = { dns: 1, tcp: 2, tls: null, ttfb: 3, total: 100 };

describe('classifyCheck', () => {
  it.each<CheckFailureReason>([
    'timeout',
    'dns',
    'tls',
    'connection',
    'ssrf',
    'redirect',
  ])('preserves failure %s', (failure) => {
    expect(classifyCheck({ timings, failure }, [200], 100)).toEqual({
      status: 'down',
      reason: failure,
    });
  });
  it.each([
    [{ timings, statusCode: 500, keywordFound: false }, 'down', 'status'],
    [{ timings, statusCode: 200, keywordFound: false }, 'down', 'keyword'],
    [{ timings, statusCode: 200, keywordFound: true }, 'up', null],
    [
      {
        timings: { ...timings, total: 101 },
        statusCode: 200,
        keywordFound: true,
      },
      'degraded',
      null,
    ],
  ] satisfies [CheckMeasurement, string, string | null][])(
    'classifies measurements',
    (measurement, status, reason) => {
      expect(classifyCheck(measurement, [200], 100)).toEqual({
        status,
        reason,
      });
    },
  );
});
