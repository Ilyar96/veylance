import { createServer, get } from 'node:http';
import { once } from 'node:events';
import { get as httpsGet } from 'node:https';
import { createServer as createTlsServer } from 'node:tls';
import { describe, expect, it, vi } from 'vitest';
import {
  preparePinnedRequest,
  SsrfBlockedError,
} from '../../common/ssrf-guard.js';

describe('SSRF guard', () => {
  it.each([
    '0.0.0.1',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '192.0.0.8',
    '192.0.2.1',
    '192.88.99.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '255.255.255.255',
    '[::]',
    '[::1]',
    '[fc00::1]',
    '[fe80::1]',
    '[ff00::1]',
    '[::ffff:127.0.0.1]',
    '[::127.0.0.1]',
    '[64:ff9b::a00:1]',
    '[2001::1]',
    '[2001:db8::1]',
    '[2002:a00:1::]',
    '[3fff::1]',
    '2130706433',
    '0x7f000001',
    '0177.0.0.1',
    '127.1',
  ])('blocks %s', async (host) => {
    await expect(
      preparePinnedRequest(`http://${host}`, []),
    ).rejects.toMatchObject({
      name: 'SsrfBlockedError',
      reason: 'forbidden_address',
    });
  });

  it.each(['8.8.8.8', '1.1.1.1', '[2606:4700:4700::1111]'])(
    'accepts a public address %s',
    async (host) => {
      await expect(
        preparePinnedRequest(`http://${host}`, []),
      ).resolves.toBeDefined();
    },
  );

  it('rejects invalid URLs and credentials', async () => {
    for (const url of [
      'not a url',
      'file:///etc/passwd',
      'http://user:pass@example.com',
    ]) {
      await expect(preparePinnedRequest(url, [])).rejects.toMatchObject({
        reason: 'invalid_url',
      });
    }
  });

  it('rejects private or mixed DNS answers and empty answers', async () => {
    for (const addresses of [
      [{ address: '10.0.0.1', family: 4 }],
      [
        { address: '8.8.8.8', family: 4 },
        { address: '::1', family: 6 },
      ],
      [{ address: 'invalid', family: 0 }],
    ]) {
      await expect(
        preparePinnedRequest('http://example.test', [], () =>
          Promise.resolve(addresses),
        ),
      ).rejects.toBeInstanceOf(SsrfBlockedError);
    }
    await expect(
      preparePinnedRequest('http://example.test', [], () =>
        Promise.resolve([]),
      ),
    ).rejects.toMatchObject({ reason: 'no_addresses' });
  });

  it('propagates resolver errors rather than bypassing the check', async () => {
    const error = new Error('DNS unavailable');
    await expect(
      preparePinnedRequest('http://example.test', [], () =>
        Promise.reject(error),
      ),
    ).rejects.toBe(error);
  });

  it('pins the checked address, preserves Host, and never resolves a second time', async () => {
    const server = createServer((request, response) => {
      response.end(request.headers.host);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Missing port');
      const resolve = vi
        .fn()
        .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }])
        .mockResolvedValueOnce([{ address: '127.0.0.2', family: 4 }]);
      const pinned = await preparePinnedRequest(
        `http://mock-target:${address.port}/ok`,
        ['mock-target'],
        resolve,
      );
      const body = await new Promise<string>((resolveBody, reject) => {
        get(pinned.url, pinned.options, (response) => {
          let result = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => {
            result += chunk;
          });
          response.on('end', () => resolveBody(result));
          response.on('error', reject);
        }).on('error', reject);
      });
      expect(body).toBe(`mock-target:${address.port}`);
      expect(resolve).toHaveBeenCalledTimes(1);
      await expect(
        preparePinnedRequest('http://other', [], () =>
          Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
        ),
      ).rejects.toMatchObject({ reason: 'forbidden_address' });
    } finally {
      await new Promise<void>((resolveClose, reject) =>
        server.close((error) => (error ? reject(error) : resolveClose())),
      );
    }
  });

  it('preserves the original DNS name for TLS SNI', async () => {
    let servername: string | undefined;
    const server = createTlsServer({
      SNICallback: (name, callback) => {
        servername = name;
        callback(new Error('Test handshake stopped'));
      },
    });
    server.on('tlsClientError', () => {});
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Missing port');
      const pinned = await preparePinnedRequest(
        `https://mock-target:${address.port}`,
        ['mock-target'],
        () => Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
      );
      await new Promise<void>((resolveError) => {
        httpsGet(pinned.url, pinned.options).on('error', () => resolveError());
      });
      expect(servername).toBe('mock-target');
    } finally {
      await new Promise<void>((resolveClose, reject) =>
        server.close((error) => (error ? reject(error) : resolveClose())),
      );
    }
  });
});
