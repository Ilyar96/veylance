import { isIP } from 'node:net';
import {
  connect,
  type Certificate,
  type DetailedPeerCertificate,
} from 'node:tls';
import {
  preparePinnedRequest,
  SsrfBlockedError,
} from '../../common/ssrf-guard.js';

type DistinguishedName = Record<string, string | string[]>;
class InvalidCertificateError extends Error {}
type CertificateDetails = {
  issuer: DistinguishedName;
  subject: DistinguishedName;
  altNames: string[];
  validFrom: string;
  validTo: string;
  fingerprint: string;
};

export type CertificateResult =
  | {
      certificate: CertificateDetails & {
        chain: CertificateDetails[];
        trustError: string | null;
      };
    }
  | { error: string };

function name(value: Certificate): DistinguishedName {
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string | string[]] => entry[1] !== undefined,
    ),
  );
}

function altNames(value: string | undefined): string[] {
  if (!value) return [];
  const result: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (escaped) escaped = false;
    else if (character === '\\' && quoted) escaped = true;
    else if (character === '"') quoted = !quoted;
    else if (character === ',' && !quoted) {
      result.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  result.push(value.slice(start).trim());
  return result;
}

function details(cert: DetailedPeerCertificate): CertificateDetails {
  const validFrom = new Date(cert.valid_from);
  const validTo = new Date(cert.valid_to);
  if (
    !cert.issuer ||
    !cert.subject ||
    !cert.fingerprint256 ||
    Number.isNaN(validFrom.getTime()) ||
    Number.isNaN(validTo.getTime())
  ) {
    throw new InvalidCertificateError('invalid_certificate');
  }
  return {
    issuer: name(cert.issuer),
    subject: name(cert.subject),
    altNames: altNames(cert.subjectaltname),
    validFrom: validFrom.toISOString(),
    validTo: validTo.toISOString(),
    fingerprint: cert.fingerprint256,
  };
}

export async function readCertificate(
  input: string,
  timeoutMs: number,
  allowedHosts: readonly string[],
): Promise<CertificateResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let socket: ReturnType<typeof connect> | undefined;
    const finish = (result: CertificateResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      resolve(result);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      reject(
        error instanceof Error
          ? error
          : new Error('Unexpected SSL check error', { cause: error }),
      );
    };
    const timer = setTimeout(() => finish({ error: 'timeout' }), timeoutMs);
    void preparePinnedRequest(input, allowedHosts)
      .then(
        ({ url: prepared, options }) => {
          if (settled) return;
          const url = new URL(prepared);
          if (url.protocol !== 'https:') {
            finish({ error: 'invalid_url' });
            return;
          }
          const hostname = url.hostname.replace(/^\[|\]$/g, '');
          socket = connect({
            host: hostname,
            port: url.port ? Number(url.port) : 443,
            lookup: options.lookup,
            servername: isIP(hostname) ? undefined : hostname,
            rejectUnauthorized: false,
          });
          socket.once('error', (error: NodeJS.ErrnoException) =>
            finish({
              error:
                error.code && /^[A-Z0-9_]+$/.test(error.code)
                  ? error.code
                  : 'connection_error',
            }),
          );
          socket.once('secureConnect', () => {
            if (!socket) return;
            try {
              const cert = socket.getPeerCertificate(true);
              const leaf = details(cert);
              const chain: CertificateDetails[] = [];
              const seen = new Set([leaf.fingerprint]);
              let current = cert.issuerCertificate;
              while (
                current &&
                !seen.has(current.fingerprint256) &&
                chain.length < 16
              ) {
                const entry = details(current);
                chain.push(entry);
                seen.add(entry.fingerprint);
                current = current.issuerCertificate;
              }
              finish({
                certificate: {
                  ...leaf,
                  chain,
                  trustError: socket.authorized
                    ? null
                    : String(socket.authorizationError || 'untrusted'),
                },
              });
            } catch (error) {
              if (error instanceof InvalidCertificateError)
                finish({ error: 'invalid_certificate' });
              else fail(error);
            }
          });
        },
        (error: unknown) => {
          if (error instanceof SsrfBlockedError) {
            finish({ error: error.reason });
          } else if (
            error instanceof Error &&
            'code' in error &&
            typeof error.code === 'string' &&
            /^[A-Z0-9_]+$/.test(error.code)
          ) {
            finish({ error: error.code });
          } else {
            fail(error);
          }
        },
      )
      .catch(fail);
  });
}
