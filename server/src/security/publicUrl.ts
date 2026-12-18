import dns from 'node:dns';
import https from 'node:https';
import { isIP } from 'node:net';
import { parseIpv6Groups } from './ssrf.js';

/**
 * Outbound URL guard for USER-supplied webhook targets. Unlike `validateServiceUrl`
 * (admin LAN services, private ranges allowed), this accepts only https URLs on an
 * admin allowlist of public hosts, and refuses to connect to any non-public address.
 */

export const WEBHOOK_TIMEOUT_MS = 5000;
export const WEBHOOK_MAX_BODY_BYTES = 8 * 1024;
const MAX_URL_LENGTH = 2048;

export interface PublicUrlValidation {
  readonly ok: boolean;
  readonly url?: URL;
  /** Short, user-safe explanation. Never contains the URL. */
  readonly reason?: string;
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, '');
}

export function validatePublicWebhookUrl(
  raw: string,
  allowedHosts: readonly string[],
): PublicUrlValidation {
  if (raw.length > MAX_URL_LENGTH) {
    return { ok: false, reason: 'The URL is too long' };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: 'That is not a valid URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'The URL must use https' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, reason: 'Credentials in the URL are not allowed' };
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    return { ok: false, reason: 'Only the default https port is allowed' };
  }
  const hostname = normalizeHost(parsed.hostname);
  if (parsed.hostname !== hostname) {
    // A trailing dot is the same host; store and send the dot-less form.
    parsed.hostname = hostname;
  }
  const bare = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (isIP(bare) !== 0) {
    return { ok: false, reason: 'IP addresses are not allowed; use a hostname' };
  }
  const allowed = allowedHosts
    .map(normalizeHost)
    .filter((h) => h.length > 0 && isIP(h) === 0);
  if (!allowed.some((h) => hostname === h || hostname.endsWith(`.${h}`))) {
    return { ok: false, reason: 'That host is not on the allowed list' };
  }
  return { ok: true, url: parsed };
}

function isPublicIpv4Octets(o: readonly number[]): boolean {
  const [a, b, c] = [o[0] ?? 0, o[1] ?? 0, o[2] ?? 0];
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 169 && b === 254) return false; // link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF + TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // deprecated 6to4 relay anycast
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

/** True only for globally routable unicast addresses. Unparseable input is not public. */
export function isPublicIp(address: string): boolean {
  const bare = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;
  const version = isIP(bare);
  if (version === 4) {
    return isPublicIpv4Octets(bare.split('.').map(Number));
  }
  if (version !== 6) {
    return false;
  }
  const groups = parseIpv6Groups(bare);
  if (!groups) return false;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  // IPv4-mapped ::ffff:a.b.c.d is judged by its embedded IPv4 address.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPublicIpv4Octets([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  }
  // Only global unicast 2000::/3 is allowed; this drops ::, ::1, fc00::/7, fe80::/10,
  // fec0::/10, ff00::/8, NAT64 64:ff9b::/96 and IPv4-compatible ::/96.
  if ((g0 & 0xe000) !== 0x2000) return false;
  if (g0 === 0x2001 && g1 === 0x0db8) return false; // documentation
  if (g0 === 0x2001 && g1 === 0) return false; // Teredo
  if (g0 === 0x2002) return false; // 6to4 can embed private IPv4
  if (g0 === 0x2001 && g1 === 2 && g2 === 0) return false; // benchmarking 2001:2::/48
  if (g0 === 0x2001 && (g1 & 0xfff0) === 0x10) return false; // ORCHID 2001:10::/28
  if (g0 === 0x3fff && (g1 & 0xf000) === 0) return false; // documentation 3fff::/20
  return true;
}

export class PublicAddressError extends Error {
  constructor(
    message: string,
    readonly code: 'unresolvable' | 'non_public',
  ) {
    super(message);
    this.name = 'PublicAddressError';
  }
}

export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

export type LookupAllFn = (
  hostname: string,
  options: { all: true },
) => Promise<readonly { address: string; family: number }[]>;

const defaultLookup: LookupAllFn = (hostname, options) => dns.promises.lookup(hostname, options);

/**
 * Resolves `hostname` and returns one vetted address. Rejects when ANY returned
 * address is non-public, so a mixed public+private answer cannot slip through.
 */
export async function resolvePublicAddress(
  hostname: string,
  lookup: LookupAllFn = defaultLookup,
): Promise<ResolvedAddress> {
  let results: readonly { address: string; family: number }[];
  try {
    results = await lookup(hostname, { all: true });
  } catch {
    throw new PublicAddressError('The host could not be resolved', 'unresolvable');
  }
  const first = results[0];
  if (!first) {
    throw new PublicAddressError('The host could not be resolved', 'unresolvable');
  }
  if (!results.every((r) => isPublicIp(r.address))) {
    throw new PublicAddressError('The host resolves to a non-public address', 'non_public');
  }
  return { address: first.address, family: isIP(first.address) === 6 ? 6 : 4 };
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | { address: string; family: number }[],
  family?: number,
) => void;

/** A `net.connect` lookup that ignores the hostname and always answers with the vetted address. */
export function createPinnedLookup(
  pinned: ResolvedAddress,
): (hostname: string, options: { all?: boolean }, cb: LookupCallback) => void {
  return (_hostname, options, cb) => {
    if (options.all === true) {
      cb(null, [{ address: pinned.address, family: pinned.family }]);
    } else {
      cb(null, pinned.address, pinned.family);
    }
  };
}

export interface WebhookRequest {
  readonly url: URL;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface WebhookRequestResult {
  readonly status: number;
}

export type WebhookTransport = (
  request: WebhookRequest,
  pinned: ResolvedAddress,
) => Promise<WebhookRequestResult>;

type HttpsRequestFn = (
  options: https.RequestOptions,
  callback: (res: NodeJS.ReadableStream & { statusCode?: number; destroy?: () => unknown }) => void,
) => {
  on(event: 'error' | 'timeout', listener: (err?: Error) => void): unknown;
  destroy(err?: Error): unknown;
  end(body?: string): unknown;
};

/**
 * Default transport: Node's https client with the TCP connection pinned to the vetted
 * IP. TLS SNI, certificate validation and the Host header still use the hostname.
 * No redirects are followed and the response body is discarded.
 */
export function createHttpsTransport(
  requestImpl: HttpsRequestFn = https.request as unknown as HttpsRequestFn,
): WebhookTransport {
  return (request, pinned) =>
    new Promise<WebhookRequestResult>((resolve, reject) => {
      const headers: Record<string, string | number> = {
        ...request.headers,
        'Content-Length': Buffer.byteLength(request.body),
      };
      const req = requestImpl(
        {
          protocol: 'https:',
          hostname: request.url.hostname,
          port: 443,
          path: `${request.url.pathname}${request.url.search}`,
          method: 'POST',
          headers,
          agent: false,
          timeout: WEBHOOK_TIMEOUT_MS,
          rejectUnauthorized: true,
          servername: request.url.hostname,
          lookup: createPinnedLookup(pinned) as unknown as https.RequestOptions['lookup'],
        },
        (res) => {
          clearTimeout(deadline);
          const status = res.statusCode ?? 0;
          res.on('error', () => undefined);
          // The body is never read: drop the connection instead of draining a trickling peer.
          res.destroy?.();
          resolve({ status });
        },
      );
      // Absolute deadline: the idle `timeout` option never fires against a peer that trickles bytes.
      const deadline = setTimeout(() => req.destroy(new Error('timeout')), WEBHOOK_TIMEOUT_MS);
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', (err) => {
        clearTimeout(deadline);
        reject(err ?? new Error('request failed'));
      });
      req.end(request.body);
    });
}

export class WebhookSendError extends Error {
  constructor(
    /** Stable, URL-free status label, e.g. `http_404`, `timeout`, `blocked`. */
    readonly status: string,
    message: string,
  ) {
    super(message);
    this.name = 'WebhookSendError';
  }
}

export interface PublicPostDeps {
  readonly allowedHosts: readonly string[];
  readonly lookup?: LookupAllFn;
  readonly transport?: WebhookTransport;
}

/**
 * Validates, resolves, pins and POSTs. Throws `WebhookSendError` with a URL-free
 * status label on any failure, including 3xx (redirects are never followed).
 */
export async function postToPublicUrl(
  rawUrl: string,
  request: { readonly headers: Readonly<Record<string, string>>; readonly body: string },
  deps: PublicPostDeps,
): Promise<number> {
  const validation = validatePublicWebhookUrl(rawUrl, deps.allowedHosts);
  if (!validation.ok || !validation.url) {
    throw new WebhookSendError('blocked', validation.reason ?? 'blocked');
  }
  if (Buffer.byteLength(request.body) > WEBHOOK_MAX_BODY_BYTES) {
    throw new WebhookSendError('payload_too_large', 'Request body exceeds the size limit');
  }
  let pinned: ResolvedAddress;
  try {
    pinned = await resolvePublicAddress(normalizeHost(validation.url.hostname), deps.lookup);
  } catch (err) {
    const code = err instanceof PublicAddressError ? err.code : 'unresolvable';
    throw new WebhookSendError(code === 'non_public' ? 'blocked' : 'dns_error', 'Address check failed');
  }
  const transport = deps.transport ?? createHttpsTransport();
  let status: number;
  try {
    ({ status } = await transport({ url: validation.url, ...request }, pinned));
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? String((err as NodeJS.ErrnoException).code) : '';
    const timedOut = err instanceof Error && (err.message === 'timeout' || code === 'ETIMEDOUT');
    throw new WebhookSendError(timedOut ? 'timeout' : 'network_error', 'Request failed');
  }
  if (status < 200 || status >= 300) {
    // 3xx included: redirects are never followed, so they count as failures.
    throw new WebhookSendError(`http_${status}`, `Unexpected response status ${status}`);
  }
  return status;
}
