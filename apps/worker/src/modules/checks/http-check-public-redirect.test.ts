import { once } from 'node:events';
import type { IncomingMessage, RequestOptions } from 'node:http';
import { createServer } from 'node:http';
import { expect, it, vi } from 'vitest';

const transport = vi.hoisted(() => ({ endpoint: '' }));

vi.mock('node:http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:http')>();
  return {
    ...actual,
    request: (
      url: string,
      options: RequestOptions,
      callback: (response: IncomingMessage) => void,
    ) => {
      if (new URL(url).hostname === '8.8.8.8') {
        return actual.request(transport.endpoint, options, callback);
      }
      return actual.request(url, options, callback);
    },
  };
});

import { executeHttpCheck } from './http-check.js';

it('revalidates a redirect from a public address before connecting to loopback', async () => {
  let internalConnections = 0;
  const internal = createServer();
  internal.on('connection', () => {
    internalConnections++;
  });
  internal.listen(0, '127.0.0.1');
  await once(internal, 'listening');
  const address = internal.address();
  if (!address || typeof address === 'string') throw new Error('Missing port');
  let publicRequests = 0;
  const publicServer = createServer((_request, response) => {
    publicRequests++;
    response.writeHead(302, { location: `http://127.0.0.1:${address.port}/` });
    response.end();
  });
  publicServer.listen(0, '127.0.0.1');
  await once(publicServer, 'listening');
  const publicAddress = publicServer.address();
  if (!publicAddress || typeof publicAddress === 'string')
    throw new Error('Missing port');
  transport.endpoint = `http://127.0.0.1:${publicAddress.port}/`;
  try {
    const result = await executeHttpCheck(
      {
        url: 'http://8.8.8.8/',
        method: 'GET',
        headers: {},
        body: null,
        keyword: null,
        timeoutSeconds: 1,
      },
      [],
    );
    expect(result).toMatchObject({ failure: 'ssrf' });
    expect(publicRequests).toBe(1);
    expect(internalConnections).toBe(0);
  } finally {
    await Promise.all(
      [internal, publicServer].map(
        (server) =>
          new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
          ),
      ),
    );
  }
});
