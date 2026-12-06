import { describe, expect, it } from 'vitest';
import {
  CreateMonitorRequestSchema,
  MonitorListQuerySchema,
  UpdateMonitorRequestSchema,
} from './monitor.js';

const valid = {
  name: 'Site',
  url: 'https://example.com',
  method: 'GET',
  intervalSeconds: 30,
  timeoutSeconds: 10,
  expectedStatusCodes: [200],
  headers: {},
  body: null,
  keyword: null,
};

describe('monitor validation', () => {
  it('accepts valid settings and partial updates', () => {
    expect(CreateMonitorRequestSchema.safeParse(valid).success).toBe(true);
    expect(UpdateMonitorRequestSchema.safeParse({ name: 'New' }).success).toBe(
      true,
    );
    expect(MonitorListQuerySchema.parse({ status: 'paused' }).limit).toBe(20);
  });

  it.each([
    ['url', 'ftp://example.com'],
    ['url', 'http://user:pass@example.com'],
    ['url', 'https://example.com/' + 'a'.repeat(2048)],
    ['url', 'not a url'],
    ['name', ''],
    ['name', 'a'.repeat(201)],
    ['method', 'TRACE'],
    ['intervalSeconds', 29],
    ['intervalSeconds', 86401],
    ['timeoutSeconds', 0],
    ['timeoutSeconds', 301],
    ['timeoutSeconds', 30],
    ['expectedStatusCodes', []],
    ['expectedStatusCodes', [99]],
    ['expectedStatusCodes', [600]],
    ['expectedStatusCodes', Array(101).fill(200)],
    [
      'headers',
      Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`x-${i}`, 'x'])),
    ],
    ['headers', { 'bad header': 'x' }],
    ['headers', { test: 'a'.repeat(4097) }],
    ['headers', { test: 'x\r\nInjected: y' }],
    ['body', 'a'.repeat(16385)],
    ['keyword', 'a'.repeat(1025)],
  ])('rejects invalid %s', (field, value) => {
    const result = CreateMonitorRequestSchema.safeParse({
      ...valid,
      [field]: value,
    });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.issues.some((issue) => issue.path[0] === field)).toBe(
        true,
      );
  });

  it('rejects empty updates, inconsistent updates and unknown statuses', () => {
    expect(UpdateMonitorRequestSchema.safeParse({}).success).toBe(false);
    expect(
      UpdateMonitorRequestSchema.safeParse({
        intervalSeconds: 30,
        timeoutSeconds: 30,
      }).success,
    ).toBe(false);
    expect(MonitorListQuerySchema.safeParse({ status: 'up' }).success).toBe(
      false,
    );
  });
});
