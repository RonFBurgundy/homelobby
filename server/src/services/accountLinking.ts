import type Database from 'better-sqlite3';
import type { AuthUser } from '@homelobby/shared';
import type { AccountLinker, AccountLinkResult } from '../providers/types.js';
import { upsertIdentity } from './identity/index.js';

const OK_TTL_MS = 30 * 60 * 1000;
const RETRY_TTL_MS = 5 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 8000;
const MAX_TRACKED_USERS = 5000;

export interface AccountLinkingLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
  info(obj: Record<string, unknown>, msg: string): void;
}

export interface CreateAccountLinkingOptions {
  readonly linkers: readonly AccountLinker[];
  readonly logger: AccountLinkingLogger;
  readonly now?: () => number;
  readonly timeoutMs?: number;
  /** When set, identities returned by linkers are persisted to the identity map. */
  readonly db?: Database.Database;
}

export interface AccountLinking {
  ensureAll(user: AuthUser, opts?: { readonly force?: boolean }): Promise<AccountLinkResult[]>;
  lastResults(userId: number): AccountLinkResult[] | null;
}

interface CachedResult {
  readonly result: AccountLinkResult;
  readonly atMs: number;
}

export function createAccountLinking(opts: CreateAccountLinkingOptions): AccountLinking {
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // Map insertion order doubles as age order for eviction.
  const cache = new Map<number, Map<string, CachedResult>>();
  const inFlight = new Map<number, Promise<AccountLinkResult[]>>();

  function isFresh(entry: CachedResult | undefined): boolean {
    if (!entry) {
      return false;
    }
    const ttl =
      entry.result.status === 'linked' || entry.result.status === 'created'
        ? OK_TTL_MS
        : RETRY_TTL_MS;
    return now() - entry.atMs < ttl;
  }

  function remember(userId: number, results: Map<string, CachedResult>): void {
    cache.delete(userId);
    cache.set(userId, results);
    while (cache.size > MAX_TRACKED_USERS) {
      const oldest = cache.keys().next();
      if (oldest.done) {
        break;
      }
      cache.delete(oldest.value);
    }
  }

  async function runLinker(linker: AccountLinker, user: AuthUser): Promise<AccountLinkResult> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<AccountLinkResult>((resolve) => {
      timer = setTimeout(() => {
        resolve({ service: linker.service, status: 'failed', detail: 'timed out' });
      }, timeoutMs);
    });
    try {
      const result = await Promise.race([linker.ensureAccount(user), timeout]);
      return result;
    } catch (error) {
      return {
        service: linker.service,
        status: 'failed',
        detail: error instanceof Error ? error.message : String(error),
      };
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  function persistIdentity(linker: AccountLinker, user: AuthUser, result: AccountLinkResult): void {
    if (!opts.db || !result.identity) {
      return;
    }
    if (result.status !== 'linked' && result.status !== 'created') {
      return;
    }
    try {
      upsertIdentity(
        opts.db,
        {
          userId: user.id,
          integration: linker.service,
          externalId: result.identity.externalId,
          username: result.identity.username ?? null,
          email: result.identity.email ?? null,
        },
        { info: opts.logger.info.bind(opts.logger) },
      );
    } catch (error) {
      opts.logger.warn(
        {
          service: linker.service,
          userId: user.id,
          error: error instanceof Error ? error.message : String(error),
        },
        'Failed to persist external identity',
      );
    }
  }

  async function run(user: AuthUser, force: boolean): Promise<AccountLinkResult[]> {
    const previous = cache.get(user.id) ?? new Map<string, CachedResult>();
    const next = new Map<string, CachedResult>(previous);
    const results = await Promise.all(
      opts.linkers.map(async (linker): Promise<AccountLinkResult> => {
        const cached = previous.get(linker.service);
        if (!force && cached && isFresh(cached)) {
          return cached.result;
        }
        const result = await runLinker(linker, user);
        next.set(linker.service, { result, atMs: now() });
        persistIdentity(linker, user, result);
        if (result.status === 'created') {
          opts.logger.info(
            { service: linker.service, userId: user.id },
            'Linked upstream account created',
          );
        } else if (result.status === 'failed') {
          opts.logger.warn(
            { service: linker.service, userId: user.id, detail: result.detail },
            'Upstream account linking failed',
          );
        }
        return result;
      }),
    );
    remember(user.id, next);
    return results;
  }

  function ensureAll(
    user: AuthUser,
    options?: { readonly force?: boolean },
  ): Promise<AccountLinkResult[]> {
    const existing = inFlight.get(user.id);
    if (existing) {
      return existing;
    }
    const promise = run(user, options?.force === true).finally(() => {
      inFlight.delete(user.id);
    });
    inFlight.set(user.id, promise);
    return promise;
  }

  function lastResults(userId: number): AccountLinkResult[] | null {
    const entry = cache.get(userId);
    if (!entry) {
      return null;
    }
    return [...entry.values()].map((cached) => cached.result);
  }

  return { ensureAll, lastResults };
}
