import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';
import { withCorrelationId } from './correlation.js';

describe('logger', () => {
  it('redacts sensitive fields at any depth and preserves the active correlation id', () => {
    const lines: string[] = [];
    const logger = createLogger('info', {
      write: (line) => {
        lines.push(line);
      },
    });
    withCorrelationId('request-id', () => {
      logger.info({
        correlationId: 'overridden',
        nested: [
          {
            deeper: {
              Authorization: 'secret',
              refresh_token: 'secret',
              password: 'secret',
            },
          },
        ],
      });
    });
    const output: unknown = JSON.parse(lines[0] ?? '');
    expect(output).toMatchObject({
      correlationId: 'request-id',
      nested: [
        {
          deeper: {
            Authorization: '[Redacted]',
            refresh_token: '[Redacted]',
            password: '[Redacted]',
          },
        },
      ],
    });
    expect(lines[0]).not.toContain('secret');
  });
});
