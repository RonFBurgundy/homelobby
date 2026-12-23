import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const PENDING_TTL_MS = 10 * 60 * 1000;
export const PENDING_COOKIE_MAX_AGE_SECONDS = 600;
export const MAX_PENDING_ENTRIES = 512;
export const MAX_PENDING_ENTRIES_PER_CLIENT = 20;

interface PendingEntry {
  readonly secret: string;
  readonly nonceHash: string;
  readonly expiresAtMs: number;
  readonly clientKey: string | undefined;
  /** True while a complete() call is in flight, so concurrent polls cannot double-complete. */
  claimed: boolean;
}

export type PendingClaim =
  | { readonly status: 'ok'; readonly secret: string }
  | { readonly status: 'busy' }
  | { readonly status: 'invalid' };

export interface PendingStore {
  /** Store a pending sign-in and return the raw nonce to set as the browser cookie. */
  put(provider: string, clientRef: string, secret: string, clientKey?: string): string;
  /** Validate the nonce and take an exclusive claim; does not consume the entry. */
  claim(provider: string, clientRef: string, nonce: string | undefined): PendingClaim;
  /** Give the claim back (sign-in still pending, or the upstream call failed). */
  release(provider: string, clientRef: string): void;
  /** Atomically delete the entry; false when it was already consumed. Call before creating a session. */
  consume(provider: string, clientRef: string): boolean;
}

export function hashPinNonce(nonce: string): string {
  return createHash('sha256').update(nonce, 'utf8').digest('hex');
}

export function verifyPinNonce(expectedHash: string, providedNonce: string | undefined): boolean {
  if (!providedNonce || providedNonce.length === 0) {
    return false;
  }
  const providedHash = hashPinNonce(providedNonce);
  const expectedBuf = Buffer.from(expectedHash, 'utf8');
  const providedBuf = Buffer.from(providedHash, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function createPendingStore(
  options: {
    readonly ttlMs?: number;
    readonly maxEntries?: number;
    readonly maxEntriesPerClient?: number;
    readonly now?: () => number;
  } = {},
): PendingStore {
  const ttlMs = options.ttlMs ?? PENDING_TTL_MS;
  const maxEntries = options.maxEntries ?? MAX_PENDING_ENTRIES;
  const maxEntriesPerClient = options.maxEntriesPerClient ?? MAX_PENDING_ENTRIES_PER_CLIENT;
  const now = options.now ?? ((): number => Date.now());
  const entries = new Map<string, PendingEntry>();
  const keyOf = (provider: string, clientRef: string): string => `${provider}:${clientRef}`;

  function prune(nowMs: number): void {
    for (const [key, entry] of entries.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        entries.delete(key);
      }
    }
  }

  function evictClientOverflow(clientKey: string): void {
    const clientKeys: string[] = [];
    for (const [entryKey, entry] of entries.entries()) {
      if (entry.clientKey === clientKey) {
        clientKeys.push(entryKey);
      }
    }
    let idx = 0;
    while (clientKeys.length - idx >= maxEntriesPerClient) {
      const oldest = clientKeys[idx];
      idx += 1;
      if (oldest !== undefined) {
        entries.delete(oldest);
      }
    }
  }

  return {
    put(provider, clientRef, secret, clientKey) {
      const nowMs = now();
      prune(nowMs);
      const key = keyOf(provider, clientRef);
      if (entries.has(key)) {
        entries.delete(key);
      }
      if (clientKey !== undefined) {
        evictClientOverflow(clientKey);
      }
      if (entries.size >= maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey !== undefined) {
          entries.delete(oldestKey);
        }
      }
      const nonce = randomBytes(32).toString('hex');
      entries.set(key, {
        secret,
        nonceHash: hashPinNonce(nonce),
        expiresAtMs: nowMs + ttlMs,
        clientKey,
        claimed: false,
      });
      return nonce;
    },
    claim(provider, clientRef, nonce) {
      const key = keyOf(provider, clientRef);
      const entry = entries.get(key);
      if (!entry || entry.expiresAtMs <= now()) {
        entries.delete(key);
        return { status: 'invalid' };
      }
      if (!verifyPinNonce(entry.nonceHash, nonce)) {
        return { status: 'invalid' };
      }
      if (entry.claimed) {
        return { status: 'busy' };
      }
      entry.claimed = true;
      return { status: 'ok', secret: entry.secret };
    },
    release(provider, clientRef) {
      const entry = entries.get(keyOf(provider, clientRef));
      if (entry) {
        entry.claimed = false;
      }
    },
    consume(provider, clientRef) {
      return entries.delete(keyOf(provider, clientRef));
    },
  };
}
