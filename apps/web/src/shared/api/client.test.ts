import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from './client';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setup(fetchMock: typeof fetch) {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('navigator', {
    locks: {
      request: (_name: string, action: () => Promise<unknown>) => action(),
    },
  });
  return new ApiClient();
}

function pathOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

afterEach(() => vi.unstubAllGlobals());

describe('API client', () => {
  it('coalesces concurrent 401 responses and retries with the new token', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: string[] = [];
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = pathOf(input);
        if (path === '/api/auth/login') return json({ accessToken: 'old' });
        if (path === '/api/auth/refresh') {
          await pending;
          return json({ accessToken: 'new' });
        }
        const token = new Headers(init?.headers).get('Authorization') ?? '';
        calls.push(token);
        return token === 'Bearer new' ? json({ ok: true }) : json({}, 401);
      },
    );
    const client = setup(fetchMock);
    await client.login({ email: 'user@example.com', password: 'password1234' });
    const requests = [client.request('/api/a'), client.request('/api/b')];
    await vi.waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url]) => url === '/api/auth/refresh'),
      ).toHaveLength(1),
    );
    release();
    const responses = await Promise.all(requests);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(calls).toEqual([
      'Bearer old',
      'Bearer old',
      'Bearer new',
      'Bearer new',
    ]);
    expect(
      fetchMock.mock.calls.filter(([url]) => url === '/api/auth/refresh'),
    ).toHaveLength(1);
  });

  it('clears the session once and does not retry after refresh failure', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) =>
      Promise.resolve(
        pathOf(input) === '/api/auth/login'
          ? json({ accessToken: 'old' })
          : json({}, 401),
      ),
    );
    const client = setup(fetchMock);
    const lost = vi.fn();
    client.setSessionLostHandler(lost);
    await client.login({ email: 'user@example.com', password: 'password1234' });
    const results = await Promise.allSettled([
      client.request('/api/a'),
      client.request('/api/b'),
    ]);
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    expect(lost).toHaveBeenCalledOnce();
    await expect(client.request('/api/c')).rejects.toThrow('Сессия завершена');
    expect(
      fetchMock.mock.calls.filter(([url]) => url === '/api/auth/refresh'),
    ).toHaveLength(1);
  });

  it('reuses a newer token when an old 401 arrives after refresh', async () => {
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = pathOf(input);
        if (path === '/api/auth/login') return json({ accessToken: 'old' });
        if (path === '/api/auth/refresh') return json({ accessToken: 'new' });
        const token = new Headers(init?.headers).get('Authorization');
        if (path === '/api/slow' && token === 'Bearer old') await delayed;
        return token === 'Bearer new' ? json({ ok: true }) : json({}, 401);
      },
    );
    const client = setup(fetchMock);
    await client.login({ email: 'user@example.com', password: 'password1234' });
    const slow = client.request('/api/slow');
    await client.request('/api/fast');
    release();
    expect((await slow).status).toBe(200);
    expect(
      fetchMock.mock.calls.filter(([url]) => url === '/api/auth/refresh'),
    ).toHaveLength(1);
  });

  it('preserves API errors and retry-after', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'HTTP_429',
            message: 'Too many requests',
            correlationId: 'id',
          }),
          { status: 429, headers: { 'Retry-After': '12' } },
        ),
      ),
    );
    const client = setup(fetchMock);
    await expect(
      client.register({ email: 'user@example.com', password: 'password1234' }),
    ).rejects.toMatchObject({
      status: 429,
      retryAfter: '12',
    } satisfies Partial<ApiError>);
  });
});
