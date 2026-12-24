/** Rejects unsafe RCON endpoints and pins DNS results before connections are made. */
import dns from 'node:dns';
import net from 'node:net';

// Private IPv4 networks (10/8, 172.16/12, 192.168/16) are allowed on purpose, because CS2
// servers commonly run on internal networks. Private IPv6 (fc00::/7) stays blocked: cloud
// metadata services use it (fd00:ec2::254).
const BLOCKED_NETWORKS: ReadonlyArray<[string, number, 'ipv4' | 'ipv6']> = [
  ['0.0.0.0', 8, 'ipv4'], // Unspecified
  ['127.0.0.0', 8, 'ipv4'], // Loopback
  ['169.254.0.0', 16, 'ipv4'], // Link-local, cloud instance metadata
  ['224.0.0.0', 3, 'ipv4'], // Multicast, reserved, broadcast
  ['::', 128, 'ipv6'], // Unspecified
  ['::1', 128, 'ipv6'], // Loopback
  ['::ffff:0:0:0', 96, 'ipv6'], // IPv4-translated (::ffff:0:a.b.c.d)
  ['fc00::', 7, 'ipv6'], // Private networks
  ['fe80::', 10, 'ipv6'], // Link-local
  ['fec0::', 10, 'ipv6'], // Site-local (deprecated)
  ['ff00::', 8, 'ipv6'], // Multicast
];

// BlockList also applies the IPv4 rules to IPv4-mapped IPv6 addresses (::ffff:a.b.c.d).
const blockList = new net.BlockList();
for (const [network, prefix, family] of BLOCKED_NETWORKS) {
  blockList.addSubnet(network, prefix, family);
}

/** The URL API returns the canonical form, with an embedded IPv4 part written as hex. */
const canonicalIPv6 = (ip: string): string => new URL(`http://[${ip}]/`).hostname.slice(1, -1);

const v4 = (high = 0, low = 0): string => [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');

/** One spelling per address, so that a server cannot be stored twice. */
export function canonicalServerHost(host: string): string {
  const value = host.trim().toLowerCase();
  if (net.isIP(value) !== 6 || value.includes('%')) return value;
  const groups = ipv6Groups(value);
  const isMapped = groups[5] === 0xffff && groups.slice(0, 5).every((group) => group === 0);
  return isMapped ? v4(groups[6], groups[7]) : canonicalIPv6(value);
}

function ipv6Groups(ip: string): number[] {
  const [head = '', tail = ''] = canonicalIPv6(ip).split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const zeros = Array<string>(Math.max(0, 8 - headGroups.length - tailGroups.length)).fill('0');
  return [...headGroups, ...zeros, ...tailGroups].map((group) => Number.parseInt(group, 16));
}

/**
 * IPv4-compatible (::a.b.c.d), NAT64 (64:ff9b::/96, 64:ff9b:1::/48) and 6to4 (2002::/16)
 * addresses carry an IPv4 address that some hosts route to, so that address is checked too.
 */
function embeddedIPv4(ip: string): string | null {
  const groups = ipv6Groups(ip);
  if (groups[0] === 0x2002) return v4(groups[1], groups[2]);
  const isNat64 = groups[0] === 0x64 && groups[1] === 0xff9b;
  if (isNat64 && groups[2] === 1) return v4(groups[6], groups[7]);
  const hasIPv4Tail = isNat64 || (groups[0] === 0 && groups[1] === 0);
  return hasIPv4Tail && groups.slice(2, 6).every((group) => group === 0)
    ? v4(groups[6], groups[7])
    : null;
}

function isBlockedIP(ip: string): boolean {
  if (net.isIP(ip) === 4) return blockList.check(ip, 'ipv4');
  // An address with a zone id (fe80::1%eth0) is link-local by definition.
  if (ip.includes('%') || blockList.check(ip, 'ipv6')) return true;
  const embedded = embeddedIPv4(ip);
  return embedded !== null && blockList.check(embedded, 'ipv4');
}

const isValidHostname = (value: string): boolean => {
  if (value === 'localhost') return false;
  const labels = value.split('.');
  return labels.every(
    (label) =>
      label.length >= 1 &&
      label.length <= 63 &&
      /^[A-Za-z0-9-]+$/.test(label) &&
      !label.startsWith('-') &&
      !label.endsWith('-')
  );
};

export type ServerHostRejection = 'invalid' | 'blocked' | 'unresolved';

/** Why a host is refused before any lookup: malformed, or a blocked literal address. */
export function serverHostRejection(host: string): 'invalid' | 'blocked' | null {
  if (typeof host !== 'string') return 'invalid';
  const value = host.trim();
  if (!value || value.length > 253) return 'invalid';
  // IPv6 zone ids (`::1%lo`) defeat canonicalisation and are never needed for a game server.
  if (value.includes('%')) return 'invalid';
  if (net.isIP(value) !== 0) return isBlockedIP(value) ? 'blocked' : null;
  return isValidHostname(value) ? null : 'invalid';
}

/**
 * Resolves a permitted server host once and returns the literal addresses that callers must
 * connect to, IPv4 first. Passing the original hostname to a later network API would allow a
 * second lookup after the validation result, reopening the DNS-rebinding boundary.
 */
export async function resolveServerHost(
  host: string
): Promise<{ addresses: string[] } | { rejection: ServerHostRejection }> {
  const rejection = serverHostRejection(host);
  if (rejection) return { rejection };
  const value = host.trim();
  if (net.isIP(value) !== 0) return { addresses: [value] };

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.promises.lookup(value, { all: true, verbatim: true });
  } catch {
    return { rejection: 'unresolved' };
  }
  if (resolved.length === 0) return { rejection: 'unresolved' };
  // One blocked address is enough to refuse the name; it may be a rebinding attempt.
  if (resolved.some(({ address }) => isBlockedIP(address))) return { rejection: 'blocked' };
  resolved.sort((a, b) => a.family - b.family);
  return { addresses: resolved.map(({ address }) => address) };
}
