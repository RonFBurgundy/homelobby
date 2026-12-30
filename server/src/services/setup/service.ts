import type {
  ActivitySourceStatus,
  ActivityUser,
  AuthUser,
  SetupItem,
  SetupOverviewResponse,
  SetupOverviewRow,
  SetupState,
  UserSetupResponse,
} from '@homelobby/shared';
import type { SetupLogger, SetupSourceRegistry } from './types.js';

export const SETUP_SOURCE_TIMEOUT_MS = 5_000;
export const SETUP_OVERVIEW_CACHE_TTL_MS = 300_000;
export const SETUP_OVERVIEW_CACHE_MAX_ENTRIES = 20;
export const SETUP_OVERVIEW_CONCURRENCY = 4;

const STATE_ORDER: Record<SetupState, number> = {
  todo: 0,
  done: 1,
  dismissed: 2,
};

export interface CreateSetupServiceOptions {
  readonly registry: SetupSourceRegistry;
  readonly log: SetupLogger;
  readonly timeoutMs?: number;
  readonly now?: () => number;
  readonly overviewCacheTtlMs?: number;
  readonly concurrency?: number;
}

export interface SetupService {
  forUser(user: AuthUser): Promise<UserSetupResponse>;
  overview(users: readonly AuthUser[]): Promise<SetupOverviewResponse>;
}

interface OverviewCacheEntry {
  readonly value: SetupOverviewResponse;
  readonly expiresAt: number;
}

class SetupSourceTimeoutError extends Error {
  constructor(sourceId: string, timeoutMs: number) {
    super(`Setup source ${sourceId} timed out after ${timeoutMs}ms`);
  }
}

function withTimeout<T>(sourceId: string, timeoutMs: number, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new SetupSourceTimeoutError(sourceId, timeoutMs)),
      timeoutMs,
    );
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('Unknown error'));
      },
    );
  });
}

function toActivityUser(user: AuthUser): ActivityUser {
  return {
    id: user.id,
    username: user.username,
    thumb: user.thumb,
  };
}

function sortItems(items: SetupItem[]): SetupItem[] {
  return items.sort((a, b) => {
    const stateDiff = STATE_ORDER[a.state] - STATE_ORDER[b.state];
    if (stateDiff !== 0) return stateDiff;
    const labelDiff = a.label.localeCompare(b.label);
    if (labelDiff !== 0) return labelDiff;
    return a.id.localeCompare(b.id);
  });
}

function buildOverviewCacheKey(users: readonly AuthUser[]): string {
  return users
    .map((u) => u.id)
    .sort((a, b) => a - b)
    .join(',');
}

export function createSetupService(options: CreateSetupServiceOptions): SetupService {
  const { registry, log } = options;
  const timeoutMs = options.timeoutMs ?? SETUP_SOURCE_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const overviewCacheTtlMs = options.overviewCacheTtlMs ?? SETUP_OVERVIEW_CACHE_TTL_MS;
  const concurrency = Math.max(1, options.concurrency ?? SETUP_OVERVIEW_CONCURRENCY);

  const overviewCache = new Map<string, OverviewCacheEntry>();

  function storeOverviewCache(key: string, value: SetupOverviewResponse): void {
    if (!overviewCache.has(key) && overviewCache.size >= SETUP_OVERVIEW_CACHE_MAX_ENTRIES) {
      const oldest = overviewCache.keys().next().value;
      if (oldest !== undefined) overviewCache.delete(oldest);
    }
    overviewCache.delete(key);
    overviewCache.set(key, { value, expiresAt: now() + overviewCacheTtlMs });
  }

  async function forUser(user: AuthUser): Promise<UserSetupResponse> {
    const activeSources = registry.list().filter((source) => source.isConfigured());
    const settled = await Promise.allSettled(
      activeSources.map((source) =>
        withTimeout(
          source.id,
          timeoutMs,
          Promise.resolve().then(() => source.list(user)),
        ),
      ),
    );

    const items: SetupItem[] = [];
    const statuses: ActivitySourceStatus[] = [];

    settled.forEach((result, index) => {
      const source = activeSources[index];
      if (source === undefined) return;
      if (result.status === 'fulfilled') {
        statuses.push({ id: source.id, ok: true });
        for (const item of result.value) {
          items.push({
            ...item,
            sourceId: source.id,
          });
        }
        return;
      }
      const message = result.reason instanceof Error ? result.reason.message : 'Unknown error';
      log.warn({ sourceId: source.id, err: message }, 'Setup source failed');
      statuses.push({ id: source.id, ok: false });
    });

    return {
      items: sortItems(items),
      sources: statuses,
    };
  }

  return {
    forUser,

    async overview(users): Promise<SetupOverviewResponse> {
      const cacheKey = buildOverviewCacheKey(users);
      const cached = overviewCache.get(cacheKey);
      if (cached !== undefined) {
        if (now() < cached.expiresAt) return cached.value;
        overviewCache.delete(cacheKey);
      }

      const rows: Array<SetupOverviewRow | undefined> = new Array<SetupOverviewRow | undefined>(
        users.length,
      );

      let cursor = 0;
      const workerCount = Math.min(concurrency, users.length);
      const workers: Array<Promise<void>> = [];
      for (let w = 0; w < workerCount; w += 1) {
        workers.push(
          (async (): Promise<void> => {
            while (cursor < users.length) {
              const index = cursor;
              cursor += 1;
              const target = users[index];
              if (target === undefined) continue;
              const result = await forUser(target);
              let done = 0;
              let dismissed = 0;
              let todo = 0;
              const linkedServices: string[] = [];
              const seenLinked = new Set<string>();
              for (const item of result.items) {
                if (item.state === 'done') done += 1;
                else if (item.state === 'dismissed') dismissed += 1;
                else todo += 1;
                if (item.sourceId === 'linked-accounts' && !seenLinked.has(item.serviceSlug)) {
                  seenLinked.add(item.serviceSlug);
                  linkedServices.push(item.serviceSlug);
                }
              }
              rows[index] = {
                user: toActivityUser(target),
                done,
                dismissed,
                todo,
                linkedServices,
              };
            }
          })(),
        );
      }
      await Promise.all(workers);

      const response: SetupOverviewResponse = {
        users: rows.filter((row): row is SetupOverviewRow => row !== undefined),
      };
      storeOverviewCache(cacheKey, response);
      return response;
    },
  };
}
