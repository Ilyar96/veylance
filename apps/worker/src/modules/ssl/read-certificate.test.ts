import { execFileSync, spawnSync } from 'node:child_process';
import { getDefaultResultOrder, setDefaultResultOrder } from 'node:dns';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSecureContext, createServer, type Server } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readCertificate } from './read-certificate.js';

let server: Server;
let directory: string;
let url: string;
let connections = 0;
const serverNames: string[] = [];

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'veylance-ssl-test-'));
  const gitOpenSsl = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
  const openssl =
    spawnSync('openssl', ['version']).status === 0
      ? 'openssl'
      : process.platform === 'win32' && existsSync(gitOpenSsl)
        ? gitOpenSsl
        : 'openssl';
  execFileSync(
    openssl,
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      join(directory, 'key.pem'),
      '-out',
      join(directory, 'cert.pem'),
      '-days',
      '2',
      '-subj',
      '/CN=localhost/O=Veylance Test',
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  );
  const key = await readFile(join(directory, 'key.pem'));
  const cert = await readFile(join(directory, 'cert.pem'));
  const context = createSecureContext({ key, cert });
  server = createServer({
    key,
    cert,
    SNICallback: (hostname, callback) => {
      serverNames.push(hostname);
      callback(null, context);
    },
  });
  server.on('connection', () => {
    connections++;
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing TLS server port');
  url = `https://127.0.0.1:${address.port}/`;
});

afterAll(async () => {
  if (server)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  if (directory) await rm(directory, { recursive: true, force: true });
});

describe('SSL certificate reading', () => {
  it('reads a self-signed certificate and records its trust error', async () => {
    const result = await readCertificate(url, 3000, ['127.0.0.1']);
    expect(result).toHaveProperty('certificate');
    if (!('certificate' in result)) throw new Error(result.error);
    expect(result.certificate).toMatchObject({
      issuer: { CN: 'localhost', O: 'Veylance Test' },
      subject: { CN: 'localhost', O: 'Veylance Test' },
      altNames: ['DNS:localhost', 'IP Address:127.0.0.1'],
      chain: [],
      trustError: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    });
    expect(result.certificate.fingerprint).toMatch(
      /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/,
    );
    expect(
      new Date(result.certificate.validFrom).getTime(),
    ).toBeLessThanOrEqual(Date.now());
    expect(new Date(result.certificate.validTo).getTime()).toBeGreaterThan(
      Date.now() + 86_000_000,
    );
  });

  it('blocks an internal address before connecting', async () => {
    const before = connections;
    expect(await readCertificate(url, 3000, [])).toEqual({
      error: 'forbidden_address',
    });
    expect(connections).toBe(before);
  });

  it('pins DNS and sends the original hostname as SNI', async () => {
    const originalOrder = getDefaultResultOrder();
    setDefaultResultOrder('ipv4first');
    try {
      const result = await readCertificate(
        url.replace('127.0.0.1', 'localhost'),
        3000,
        ['localhost'],
      );
      expect(result).toHaveProperty('certificate');
      expect(serverNames).toContain('localhost');
    } finally {
      setDefaultResultOrder(originalOrder);
    }
  });
});
