import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { classifyCheck } from './classify-check.js';
import { executeHttpCheck } from './http-check.js';

const mockTargetPath = new URL(
  '../../../../mock-target/src/server.ts',
  import.meta.url,
).href;
const { createMockTargetServer } = (await import(mockTargetPath)) as {
  createMockTargetServer: () => Server;
};

let server: Server;
let base: string;

beforeAll(async () => {
  server = createMockTargetServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing port');
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

const settings = (url: string, keyword: string | null = null) => ({
  url,
  method: 'GET' as const,
  headers: {},
  body: null,
  keyword,
  timeoutSeconds: 1,
});

describe('HTTP checks', () => {
  it('measures a successful response and phase durations', async () => {
    const result = await executeHttpCheck(
      settings(`${base}/keyword?text=hello`, 'hello'),
      ['127.0.0.1'],
    );
    expect(result).toMatchObject({ statusCode: 200, keywordFound: true });
    const { dns, tcp, tls, ttfb, total } = result.timings;
    expect(dns).toBeGreaterThanOrEqual(0);
    expect(tcp).not.toBeNull();
    expect(tcp).toBeGreaterThanOrEqual(0);
    expect(tls).toBeNull();
    expect(ttfb).not.toBeNull();
    expect(ttfb).toBeGreaterThanOrEqual(0);
    expect(total).toBeGreaterThanOrEqual(dns + (tcp ?? 0) + (ttfb ?? 0));
  });
  it('classifies slow, error, timeout, and missing keyword responses', async () => {
    for (const [path, keyword, threshold, status, reason] of [
      ['/slow?ms=60', null, 10, 'degraded', null],
      ['/500', null, 1000, 'down', 'status'],
      ['/timeout', null, 1000, 'down', 'timeout'],
      ['/ok', 'missing', 1000, 'down', 'keyword'],
    ] as const) {
      const result = await executeHttpCheck(settings(base + path, keyword), [
        '127.0.0.1',
      ]);
      expect(classifyCheck(result, [200], threshold)).toEqual({
        status,
        reason,
      });
    }
  });
  it('limits redirects and response body', async () => {
    expect(
      await executeHttpCheck(settings(`${base}/redirect?count=6`), [
        '127.0.0.1',
      ]),
    ).toMatchObject({ failure: 'redirect' });
    expect(
      await executeHttpCheck(settings(`${base}/big?size=2097152`, 'xxx'), [
        '127.0.0.1',
      ]),
    ).toMatchObject({ statusCode: 200, keywordFound: true });
    expect(
      await executeHttpCheck(settings(`${base}/big?size=2097152`, 'y'), [
        '127.0.0.1',
      ]),
    ).toMatchObject({ statusCode: 200, keywordFound: false });
  });
  it('blocks a redirect to an untrusted local address before connecting', async () => {
    let connections = 0;
    const target = createServer();
    target.on('connection', () => {
      connections++;
    });
    target.listen(0, '127.0.0.1');
    await once(target, 'listening');
    const address = target.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing port');
    try {
      const redirectServer = createServer((_req, res) => {
        res.writeHead(302, { location: `http://127.0.0.1:${address.port}/` });
        res.end();
      });
      redirectServer.listen(0, 'localhost');
      await once(redirectServer, 'listening');
      const redirectAddress = redirectServer.address();
      if (!redirectAddress || typeof redirectAddress === 'string')
        throw new Error('Missing port');
      try {
        expect(
          await executeHttpCheck(
            settings(`http://localhost:${redirectAddress.port}/`),
            ['localhost'],
          ),
        ).toMatchObject({ failure: 'ssrf' });
        expect(connections).toBe(0);
      } finally {
        await new Promise<void>((resolve, reject) =>
          redirectServer.close((error) => (error ? reject(error) : resolve())),
        );
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        target.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it('does not forward custom headers or body to a different origin', async () => {
    let received:
      | {
          method?: string;
          authorization?: string;
          secret?: string;
          body: string;
          agent?: string;
        }
      | undefined;
    const target = createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => {
        body += chunk;
      });
      request.on('end', () => {
        received = {
          method: request.method,
          authorization: request.headers.authorization,
          secret: request.headers['x-secret'] as string | undefined,
          agent: request.headers['user-agent'],
          body,
        };
        response.end('ok');
      });
    });
    target.listen(0, '127.0.0.1');
    await once(target, 'listening');
    const address = target.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing port');
    const redirect = createServer((_request, response) => {
      response.writeHead(307, {
        location: `http://127.0.0.1:${address.port}/`,
      });
      response.end();
    });
    redirect.listen(0, '127.0.0.1');
    await once(redirect, 'listening');
    const redirectAddress = redirect.address();
    if (!redirectAddress || typeof redirectAddress === 'string')
      throw new Error('Missing port');
    try {
      const result = await executeHttpCheck(
        {
          ...settings(`http://127.0.0.1:${redirectAddress.port}/`),
          method: 'POST',
          headers: {
            authorization: 'secret',
            'x-secret': 'secret',
            'user-agent': 'spoof',
          },
          body: 'secret',
        },
        ['127.0.0.1'],
      );
      expect(result).toMatchObject({ statusCode: 200 });
      expect(received).toEqual({
        method: 'GET',
        authorization: undefined,
        secret: undefined,
        body: '',
        agent: 'Veylance/1.0',
      });
    } finally {
      await Promise.all(
        [target, redirect].map(
          (item) =>
            new Promise<void>((resolve, reject) =>
              item.close((error) => (error ? reject(error) : resolve())),
            ),
        ),
      );
    }
  });

  it('classifies a failed TLS handshake', async () => {
    expect(
      await executeHttpCheck(settings(base.replace('http:', 'https:')), [
        '127.0.0.1',
      ]),
    ).toMatchObject({ failure: 'tls' });
  });

  it('uses one timeout for the entire redirect chain', async () => {
    let requests = 0;
    const chain = createServer((_request, response) => {
      requests++;
      const current = requests;
      const timer = setTimeout(() => {
        if (current === 1) response.writeHead(302, { location: '/next' });
        response.end('ok');
      }, 600);
      response.on('close', () => clearTimeout(timer));
    });

    chain.listen(0, '127.0.0.1');
    await once(chain, 'listening');
    const address = chain.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing port');
    try {
      expect(
        await executeHttpCheck(settings(`http://127.0.0.1:${address.port}/`), [
          '127.0.0.1',
        ]),
      ).toMatchObject({ failure: 'timeout' });
      expect(requests).toBe(2);
    } finally {
      await new Promise<void>((resolve, reject) =>
        chain.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it('does not search beyond the response limit', async () => {
    const large = createServer((_request, response) => {
      response.end(
        Buffer.concat([Buffer.alloc(1024 * 1024, 'x'), Buffer.from('needle')]),
      );
    });
    large.listen(0, '127.0.0.1');
    await once(large, 'listening');
    const address = large.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing port');
    try {
      expect(
        await executeHttpCheck(
          settings(`http://127.0.0.1:${address.port}/`, 'needle'),
          ['127.0.0.1'],
        ),
      ).toMatchObject({ statusCode: 200, keywordFound: false });
    } finally {
      await new Promise<void>((resolve, reject) =>
        large.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
