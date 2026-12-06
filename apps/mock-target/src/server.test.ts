import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createMockTargetServer } from './server.js';

describe('mock target', () => {
  const servers: ReturnType<typeof createMockTargetServer>[] = [];

  async function start(): Promise<string> {
    const server = createMockTargetServer();
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
            server.closeAllConnections();
          }),
      ),
    );
  });

  it('serves success, errors, text, bytes, and unknown routes', async () => {
    const base = await start();
    expect((await fetch(`${base}/ok`)).status).toBe(200);
    expect((await fetch(`${base}/500`)).status).toBe(500);
    expect(
      await (await fetch(`${base}/keyword?text=hello%20world`)).text(),
    ).toBe('hello world');
    expect(
      (await (await fetch(`${base}/big?size=4097`)).arrayBuffer()).byteLength,
    ).toBe(4097);
    expect((await fetch(`${base}/unknown`)).status).toBe(404);
    expect((await fetch(`${base}/ok`, { method: 'POST' })).status).toBe(405);
  });

  it('delays slow responses and leaves timeout connections unanswered', async () => {
    const base = await start();
    const started = performance.now();
    expect((await fetch(`${base}/slow?ms=100`)).status).toBe(200);
    expect(performance.now() - started).toBeGreaterThanOrEqual(90);
    await expect(
      fetch(`${base}/timeout`, { signal: AbortSignal.timeout(100) }),
    ).rejects.toThrow();
  });

  it('repeats a pattern independently and resets it for a new server', async () => {
    const first = await start();
    const sequence = async (base: string): Promise<number[]> => {
      const results: number[] = [];
      for (let i = 0; i < 5; i++) {
        results.push((await fetch(`${base}/flaky?pattern=SFF`)).status);
      }
      return results;
    };
    expect(await sequence(first)).toEqual([200, 500, 500, 200, 500]);
    expect((await fetch(`${first}/flaky?pattern=F`)).status).toBe(500);
    expect(await sequence(await start())).toEqual([200, 500, 500, 200, 500]);
  });

  it('performs the requested number of redirects to the given destination', async () => {
    const base = await start();
    let path = '/redirect?count=3&to=%2Fkeyword%3Ftext%3Ddone';
    for (let i = 0; i < 3; i++) {
      const response = await fetch(base + path, { redirect: 'manual' });
      expect(response.status).toBe(302);
      path = response.headers.get('location') ?? '';
    }
    expect(path).toBe('/keyword?text=done');
    expect(await (await fetch(base + path)).text()).toBe('done');
    expect(
      (await fetch(`${base}/redirect?count=0`, { redirect: 'manual' })).status,
    ).toBe(200);
    const external = await fetch(
      `${base}/redirect?to=https%3A%2F%2Fexample.com`,
      {
        redirect: 'manual',
      },
    );
    expect(external.headers.get('location')).toBe('https://example.com/');
  });

  it('toggles failure mode without breaking health and control', async () => {
    const base = await start();
    expect(
      (await fetch(`${base}/control?mode=fail`, { method: 'POST' })).status,
    ).toBe(200);
    expect((await fetch(`${base}/ok`)).status).toBe(500);
    expect((await fetch(`${base}/timeout`)).status).toBe(500);
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect(
      (await fetch(`${base}/control?mode=normal`, { method: 'POST' })).status,
    ).toBe(200);
    expect((await fetch(`${base}/ok`)).status).toBe(200);
  });

  it('rejects invalid parameters explicitly', async () => {
    const base = await start();
    for (const path of [
      '/slow?ms=-1',
      '/slow?ms=60001',
      '/big?size=10485761',
      '/big?size=1.5',
      '/flaky?pattern=BAD',
      '/redirect?count=101',
      '/redirect?to=javascript%3Aalert(1)',
      '/redirect?to=%2F%2Fexample.com',
    ]) {
      expect((await fetch(base + path)).status, path).toBe(400);
    }
    expect(
      (await fetch(`${base}/control?mode=other`, { method: 'POST' })).status,
    ).toBe(400);
  });
});
