import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { performance } from 'node:perf_hooks';
import type {
  CheckFailureReason,
  CheckMeasurement,
  CheckTimings,
  Monitor,
} from '@veylance/contracts';
import {
  preparePinnedRequest,
  SsrfBlockedError,
} from '../../common/ssrf-guard.js';

const MAX_REDIRECTS = 5;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const USER_AGENT = 'Veylance/1.0';

type Settings = Pick<
  Monitor,
  'url' | 'method' | 'headers' | 'body' | 'keyword' | 'timeoutSeconds'
>;

class CheckError extends Error {
  constructor(readonly reason: CheckFailureReason) {
    super(reason);
  }
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new CheckError('timeout'));
      return;
    }
    const abort = (): void => reject(new CheckError('timeout'));
    signal.addEventListener('abort', abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

function readResponse(
  response: IncomingMessage,
  keyword: string | null,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    response.on('data', (chunk: Buffer) => {
      const remaining = MAX_RESPONSE_BYTES - size;
      chunks.push(chunk.subarray(0, remaining));
      size += Math.min(chunk.length, remaining);
      if (size === MAX_RESPONSE_BYTES) {
        resolve(
          keyword === null ||
            Buffer.concat(chunks).toString('utf8').includes(keyword),
        );
        response.destroy();
      }
    });
    response.on('end', () =>
      resolve(
        keyword === null ||
          Buffer.concat(chunks).toString('utf8').includes(keyword),
      ),
    );
    response.on('error', reject);
    response.on('aborted', () => reject(new Error('Response aborted')));
  });
}

export async function executeHttpCheck(
  monitor: Settings,
  allowedHosts: readonly string[],
): Promise<CheckMeasurement> {
  const start = performance.now();
  const timings: CheckTimings = {
    dns: 0,
    tcp: null,
    tls: null,
    ttfb: null,
    total: 0,
  };
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    monitor.timeoutSeconds * 1000,
  );
  let url = monitor.url;
  let method = monitor.method;
  let body = monitor.body;
  let headers = Object.fromEntries(
    Object.entries(monitor.headers).filter(
      ([name]) => !['host', 'user-agent'].includes(name.toLowerCase()),
    ),
  );
  const done = <T extends Omit<CheckMeasurement, 'timings'>>(
    result: T,
  ): T & { timings: CheckTimings } => {
    timings.total = performance.now() - start;
    return { ...result, timings };
  };
  try {
    for (let redirects = 0; ; redirects++) {
      const dnsStart = performance.now();
      let pinned;
      try {
        pinned = await abortable(
          preparePinnedRequest(url, allowedHosts),
          controller.signal,
        );
      } catch (error) {
        timings.dns += performance.now() - dnsStart;
        if (error instanceof CheckError) throw error;
        if (error instanceof SsrfBlockedError) {
          throw new CheckError(
            error.reason === 'no_addresses' ? 'dns' : 'ssrf',
          );
        }
        if (error instanceof Error && 'code' in error) {
          throw new CheckError('dns');
        }
        throw error;
      }
      timings.dns += performance.now() - dnsStart;
      const secure = new URL(pinned.url).protocol === 'https:';
      const result = await new Promise<{
        statusCode: number;
        location?: string;
        keywordFound: boolean;
      }>((resolve, reject) => {
        let connected = false;
        let secured = false;
        const connectStart = performance.now();
        const request = (secure ? httpsRequest : httpRequest)(
          pinned.url,
          {
            ...pinned.options,
            method,
            headers: { ...headers, 'user-agent': USER_AGENT },
            signal: controller.signal,
          },
          (response) => {
            const responseAt = performance.now();
            timings.ttfb =
              (timings.ttfb ?? 0) +
              responseAt -
              (secure ? secureAt : connectedAt);
            const statusCode = response.statusCode ?? 0;
            const location = response.headers.location;
            if ([301, 302, 303, 307, 308].includes(statusCode) && location) {
              response.destroy();
              resolve({ statusCode, location, keywordFound: false });
              return;
            }
            readResponse(response, monitor.keyword).then(
              (keywordFound) => resolve({ statusCode, keywordFound }),
              () => reject(new CheckError('connection')),
            );
          },
        );
        let connectedAt = connectStart;
        let secureAt = connectStart;
        request.on('socket', (socket) => {
          socket.once('connect', () => {
            connected = true;
            connectedAt = performance.now();
            timings.tcp = (timings.tcp ?? 0) + connectedAt - connectStart;
          });
          socket.once('secureConnect', () => {
            secured = true;
            secureAt = performance.now();
            timings.tls = (timings.tls ?? 0) + secureAt - connectedAt;
          });
        });
        request.on('error', () => {
          if (controller.signal.aborted) reject(new CheckError('timeout'));
          else if (secure && connected && !secured)
            reject(new CheckError('tls'));
          else reject(new CheckError('connection'));
        });
        request.end(body ?? undefined);
      });
      if (!result.location)
        return done({
          statusCode: result.statusCode,
          keywordFound: result.keywordFound,
        });
      if (redirects >= MAX_REDIRECTS) throw new CheckError('redirect');
      let next: URL;
      try {
        next = new URL(result.location, pinned.url);
      } catch {
        throw new CheckError('redirect');
      }
      if (!['http:', 'https:'].includes(next.protocol))
        throw new CheckError('redirect');
      if (next.origin !== new URL(pinned.url).origin) {
        headers = {};
        body = null;
        if (method !== 'HEAD') method = 'GET';
      } else if (
        result.statusCode === 303 ||
        ([301, 302].includes(result.statusCode) && method === 'POST')
      ) {
        if (method !== 'HEAD') method = 'GET';
        body = null;
        headers = Object.fromEntries(
          Object.entries(headers).filter(
            ([name]) =>
              !['content-length', 'content-type', 'transfer-encoding'].includes(
                name.toLowerCase(),
              ),
          ),
        );
      }
      url = next.href;
    }
  } catch (error) {
    if (controller.signal.aborted) return done({ failure: 'timeout' });
    if (error instanceof CheckError) return done({ failure: error.reason });
    if (error instanceof Error && 'code' in error) {
      return done({ failure: 'connection' });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
