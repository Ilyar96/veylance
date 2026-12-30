import type { LookupAddress } from 'node:dns';
import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(address, prefix, 'ipv4');
}
for (const [address, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  blocked.addSubnet(address, prefix, 'ipv6');
}
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

export type SsrfBlockReason =
  'invalid_url' | 'forbidden_address' | 'no_addresses';

export class SsrfBlockedError extends Error {
  constructor(readonly reason: SsrfBlockReason) {
    super(`SSRF protection: ${reason}`);
    this.name = 'SsrfBlockedError';
  }
}

type Resolver = (hostname: string) => Promise<LookupAddress[]>;

function isPublic({ address, family }: LookupAddress): boolean {
  if (isIP(address) !== family) return false;
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6) {
    return globalIpv6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
  }
  return false;
}

export async function preparePinnedRequest(
  input: string,
  allowedHosts: readonly string[],
  resolve: Resolver = (hostname) =>
    dnsLookup(hostname, { all: true, verbatim: true }),
): Promise<{ url: string; options: { lookup: LookupFunction; agent: false } }> {
  if (!URL.canParse(input)) throw new SsrfBlockedError('invalid_url');
  const url = new URL(input);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password
  ) {
    throw new SsrfBlockedError('invalid_url');
  }
  const hostname = url.hostname.startsWith('[')
    ? url.hostname.slice(1, -1)
    : url.hostname;
  const family = isIP(hostname);
  const addresses = family
    ? [{ address: hostname, family }]
    : await resolve(hostname);
  if (addresses.length === 0) throw new SsrfBlockedError('no_addresses');
  if (
    addresses.some(
      (entry) =>
        (entry.family !== 4 && entry.family !== 6) ||
        isIP(entry.address) !== entry.family ||
        (!allowedHosts.includes(url.hostname) && !isPublic(entry)),
    )
  ) {
    throw new SsrfBlockedError('forbidden_address');
  }
  const selected = addresses[0];
  if (!selected) throw new SsrfBlockedError('no_addresses');
  const lookup: LookupFunction = (_hostname, options, callback) => {
    if (options.all) callback(null, [selected]);
    else callback(null, selected.address, selected.family);
  };
  return { url: url.href, options: { lookup, agent: false } };
}
