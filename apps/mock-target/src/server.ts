import { createServer, type Server } from 'node:http';

function integerParameter(
  value: string | null,
  fallback: number,
  max: number,
): number | undefined {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= max ? parsed : undefined;
}

export function createMockTargetServer(): Server {
  let failing = false;
  const sequences = new Map<string, number>();

  return createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const send = (status: number, body: string | Buffer): void => {
      response.writeHead(status, {
        'content-type': 'text/plain; charset=utf-8',
      });
      response.end(body);
    };

    if (url.pathname === '/health' && request.method === 'GET') {
      send(200, 'healthy');
      return;
    }

    if (url.pathname === '/control' && request.method === 'POST') {
      const mode = url.searchParams.get('mode');
      if (mode !== 'fail' && mode !== 'normal') {
        send(400, 'mode must be fail or normal');
        return;
      }
      failing = mode === 'fail';
      send(200, mode);
      return;
    }

    if (request.method !== 'GET') {
      send(405, 'method not allowed');
      return;
    }
    if (failing) {
      send(500, 'forced failure');
      return;
    }

    switch (url.pathname) {
      case '/ok':
        send(200, 'ok');
        return;
      case '/500':
        send(500, 'error');
        return;
      case '/slow': {
        const delay = integerParameter(
          url.searchParams.get('ms'),
          1000,
          60_000,
        );
        if (delay === undefined) {
          send(400, 'ms must be an integer between 0 and 60000');
          return;
        }
        const timer = setTimeout(() => send(200, 'slow'), delay);
        response.once('close', () => clearTimeout(timer));
        return;
      }
      case '/timeout':
        return;
      case '/flaky': {
        const pattern = url.searchParams.get('pattern') ?? 'SF';
        if (!/^[SF]{1,100}$/.test(pattern)) {
          send(400, 'pattern must contain 1 to 100 S or F characters');
          return;
        }
        const index = sequences.get(pattern) ?? 0;
        sequences.set(pattern, (index + 1) % pattern.length);
        const success = pattern[index] === 'S';
        send(success ? 200 : 500, success ? 'ok' : 'error');
        return;
      }
      case '/keyword':
        send(200, url.searchParams.get('text') ?? 'keyword');
        return;
      case '/big': {
        const size = integerParameter(
          url.searchParams.get('size'),
          1024,
          10 * 1024 * 1024,
        );
        if (size === undefined) {
          send(400, 'size must be an integer between 0 and 10485760');
          return;
        }
        send(200, Buffer.alloc(size, 'x'));
        return;
      }
      case '/redirect': {
        const count = integerParameter(url.searchParams.get('count'), 1, 100);
        const target = url.searchParams.get('to') ?? '/ok';
        let destination: URL;
        try {
          destination = new URL(target, 'http://localhost');
        } catch {
          send(400, 'invalid redirect parameters');
          return;
        }
        if (
          count === undefined ||
          /[\r\n]/.test(target) ||
          !target ||
          (!target.startsWith('/') && !/^https?:\/\//i.test(target)) ||
          target.startsWith('//') ||
          !['http:', 'https:'].includes(destination.protocol)
        ) {
          send(400, 'invalid redirect parameters');
          return;
        }
        if (count === 0) {
          send(200, 'redirect complete');
          return;
        }
        const location =
          count === 1
            ? target.startsWith('/')
              ? `${destination.pathname}${destination.search}${destination.hash}`
              : destination.href
            : `/redirect?${new URLSearchParams({ count: String(count - 1), to: target }).toString()}`;
        response.writeHead(302, { location });
        response.end();
        return;
      }
      default:
        send(404, 'not found');
    }
  });
}
