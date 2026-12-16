import { describe, expect, it } from 'vitest';
import { getApiOrigin } from './env';

describe('API origin', () => {
  it('accepts an HTTP origin', () => {
    expect(getApiOrigin('http://localhost:3000/')).toBe(
      'http://localhost:3000',
    );
  });

  it.each([
    'file:///tmp',
    'http://localhost/path',
    'http://user:pass@localhost',
    'not a URL',
  ])('rejects invalid origin %s', (origin) =>
    expect(() => getApiOrigin(origin)).toThrow(),
  );
});
