import { isIP } from 'node:net';

const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
  'fd00:ec2::254',
]);

function isBlockedIpv4Octets(first: number, second: number): boolean {
  // Block link-local / cloud metadata 169.254.0.0/16 and 0.0.0.0/8
  if (first === 169 && second === 254) {
    return true;
  }
  if (first === 0) {
    return true;
  }
  return false;
}

export type Ipv6Groups = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export function parseIpv6Groups(ip: string): Ipv6Groups | null {
  let normalized = (ip.split('%')[0] ?? ip).toLowerCase();

  // Convert embedded dotted-quad IPv4 suffix (e.g. ::ffff:169.254.169.254) to two 16-bit hex groups
  if (normalized.includes('.')) {
    const lastColon = normalized.lastIndexOf(':');
    if (lastColon === -1) {
      return null;
    }
    const ipv4Part = normalized.slice(lastColon + 1);
    const octets = ipv4Part.split('.').map(Number);
    if (
      octets.length !== 4 ||
      octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)
    ) {
      return null;
    }
    const hi = ((octets[0] ?? 0) << 8) | (octets[1] ?? 0);
    const lo = ((octets[2] ?? 0) << 8) | (octets[3] ?? 0);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi.toString(16)}:${lo.toString(16)}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) {
    return null;
  }

  let rawGroups: string[];
  if (halves.length === 2) {
    const left = halves[0] ?? '';
    const right = halves[1] ?? '';
    const leftParts = left === '' ? [] : left.split(':');
    const rightParts = right === '' ? [] : right.split(':');
    const missing = 8 - leftParts.length - rightParts.length;
    if (missing < 0) {
      return null;
    }
    rawGroups = [...leftParts, ...Array<string>(missing).fill('0'), ...rightParts];
  } else {
    rawGroups = normalized.split(':');
    if (rawGroups.length !== 8) {
      return null;
    }
  }

  const parsed: number[] = [];
  for (const group of rawGroups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) {
      return null;
    }
    parsed.push(Number.parseInt(group, 16));
  }

  if (parsed.length !== 8) {
    return null;
  }

  return [
    parsed[0] ?? 0,
    parsed[1] ?? 0,
    parsed[2] ?? 0,
    parsed[3] ?? 0,
    parsed[4] ?? 0,
    parsed[5] ?? 0,
    parsed[6] ?? 0,
    parsed[7] ?? 0,
  ];
}

function isBlockedIp(host: string): boolean {
  const unbracketed = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  const ipVersion = isIP(unbracketed);
  if (ipVersion === 4) {
    const parts = unbracketed.split('.').map(Number);
    const first = parts[0];
    const second = parts[1];
    if (first === undefined || second === undefined) {
      return false;
    }
    return isBlockedIpv4Octets(first, second);
  }
  if (ipVersion === 6) {
    const groups = parseIpv6Groups(unbracketed);
    if (!groups) {
      return true;
    }
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

    // Block unspecified address ::
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 0) {
      return true;
    }

    // Block IPv6 link-local fe80::/10
    if ((g0 & 0xffc0) === 0xfe80) {
      return true;
    }

    // Block AWS IMDSv2 IPv6 endpoint fd00:ec2::254
    if (
      g0 === 0xfd00 &&
      g1 === 0x0ec2 &&
      g2 === 0 &&
      g3 === 0 &&
      g4 === 0 &&
      g5 === 0 &&
      g6 === 0 &&
      g7 === 0x0254
    ) {
      return true;
    }

    // Block IPv4-mapped ::ffff:0:0/96 and IPv4-compatible ::/96 when embedded IPv4 is blocked
    const isIpv4Mapped = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff;
    const isIpv4Compatible =
      g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && (g6 !== 0 || g7 > 1);
    if (isIpv4Mapped || isIpv4Compatible) {
      const a = (g6 >> 8) & 0xff;
      const b = g6 & 0xff;
      return isBlockedIpv4Octets(a, b);
    }
  }
  return false;
}

export interface UrlValidationResult {
  readonly ok: boolean;
  readonly url?: URL;
  readonly reason?: string;
}

/**
 * Validates an admin-configured service or health-probe URL.
 * Allows HTTP/HTTPS on LAN/VPN/public hosts while blocking non-HTTP schemes,
 * embedded credentials, and link-local/cloud metadata addresses.
 */
export function validateServiceUrl(rawUrl: string): UrlValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL syntax' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: `Unsupported protocol: ${parsed.protocol}` };
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, reason: 'Embedded credentials in URL are not allowed' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (BLOCKED_HOSTNAMES.has(hostname) || isBlockedIp(hostname)) {
    return { ok: false, reason: `Blocked destination host: ${hostname}` };
  }

  return { ok: true, url: parsed };
}
