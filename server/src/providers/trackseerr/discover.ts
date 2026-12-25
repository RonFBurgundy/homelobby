import type {
  AuthUser,
  MusicDiscoverResponse,
  MusicDiscoveryItem,
  MusicDiscoveryRow,
  MusicForMeResponse,
  MusicForMeRowPage,
} from '@homelobby/shared';
import {
  normalizeDiscoveryItem,
  normalizeForMeSetup,
  type RawTrackseerrForMeResponse,
  type RawTrackseerrListResponse,
  type RawTrackseerrRow,
} from './normalize/discovery.js';
import type { TrackseerrContext, TrackseerrDiscoverParams } from './transport.js';

const DISCOVER_CACHE_TTL_MS = 30_000;
const DISCOVER_CACHE_MAX = 300;

export function createTrackseerrDiscover(ctx: TrackseerrContext) {
  const discoverCache = new Map<string, { readonly value: unknown; readonly expiresAt: number }>();

  function discoverCacheGet<T>(key: string): T | undefined {
    const hit = discoverCache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.value as T;
    discoverCache.delete(key);
    return undefined;
  }

  function discoverCacheSet(key: string, value: unknown): void {
    if (!discoverCache.has(key) && discoverCache.size >= DISCOVER_CACHE_MAX) {
      const now = Date.now();
      for (const [k, entry] of discoverCache) {
        if (entry.expiresAt <= now) discoverCache.delete(k);
      }
      while (discoverCache.size >= DISCOVER_CACHE_MAX) {
        const oldest = discoverCache.keys().next();
        if (oldest.done) break;
        discoverCache.delete(oldest.value);
      }
    }
    discoverCache.set(key, { value, expiresAt: Date.now() + DISCOVER_CACHE_TTL_MS });
  }

  async function discover(
    user: AuthUser,
    params: TrackseerrDiscoverParams,
  ): Promise<MusicDiscoverResponse> {
    const query = (params.query ?? '').trim();

    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return {
        configured: false,
        feed: params.feed,
        query,
        items: [],
      };
    }

    let pathname: string;
    const searchParams: Record<string, string> = {};

    if (query.length > 0) {
      pathname = '/api/discovery/search';
      searchParams['q'] = query;
      searchParams['type'] = params.type ?? 'album';
    } else if (params.feed === 'new_releases') {
      pathname = '/api/discovery/new-releases';
    } else {
      pathname = '/api/discovery/trending';
    }

    const cacheKey = `discover:${user.id}:${pathname}:${searchParams['q'] ?? ''}:${searchParams['type'] ?? ''}`;
    const cached = discoverCacheGet<MusicDiscoverResponse>(cacheKey);
    if (cached) {
      return cached;
    }

    const payload = await ctx.requestJson<RawTrackseerrListResponse>(user, pathname, {
      searchParams,
    });
    const rawItems = Array.isArray(payload.items) ? payload.items : [];

    const items: MusicDiscoveryItem[] = [];
    for (const raw of rawItems) {
      const normalized = normalizeDiscoveryItem(raw);
      if (normalized) {
        items.push(normalized);
      }
    }

    const result: MusicDiscoverResponse = {
      configured: true,
      feed: params.feed,
      query,
      items,
    };
    discoverCacheSet(cacheKey, result);
    return result;
  }

  async function getForMeRowPage(
    user: AuthUser,
    key: string,
    offset: number,
    limit: number,
  ): Promise<MusicForMeRowPage> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { key, title: key, kind: 'albums', items: [], offset, hasMore: false };
    }

    const payload = await ctx.requestJson<RawTrackseerrRow>(
      user,
      `/api/discovery/for-me/rows/${encodeURIComponent(key)}`,
      { searchParams: { offset: String(offset), limit: String(limit) } },
    );

    const rawTitle = typeof payload.title === 'string' ? payload.title.trim() : '';
    const rawKind = typeof payload.kind === 'string' ? payload.kind.trim() : '';
    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    const items: MusicDiscoveryItem[] = [];
    for (const rawItem of rawItems) {
      const normalized = normalizeDiscoveryItem(rawItem);
      if (normalized) {
        items.push(normalized);
      }
    }

    return {
      key,
      title: rawTitle.length > 0 ? rawTitle : key,
      kind: rawKind.length > 0 ? rawKind : 'albums',
      items,
      offset,
      hasMore: rawItems.length === limit,
    };
  }

  async function discoverForMe(user: AuthUser): Promise<MusicForMeResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return {
        configured: false,
        rows: [],
        setup: null,
      };
    }

    const cacheKey = `forMe:${user.id}`;
    const cached = discoverCacheGet<MusicForMeResponse>(cacheKey);
    if (cached) {
      return cached;
    }

    const payload = await ctx.requestJson<RawTrackseerrForMeResponse | RawTrackseerrRow[]>(
      user,
      '/api/discovery/for-me',
    );
    const rawRows = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.rows)
        ? payload.rows
        : [];

    const rows: MusicDiscoveryRow[] = [];
    for (const rawRow of rawRows) {
      const key = typeof rawRow.key === 'string' ? rawRow.key.trim() : '';
      const title = typeof rawRow.title === 'string' ? rawRow.title.trim() : '';
      const kind =
        typeof rawRow.kind === 'string' && rawRow.kind.trim().length > 0
          ? rawRow.kind.trim()
          : 'albums';

      if (key.length === 0 || title.length === 0) {
        continue;
      }

      const rawItems = Array.isArray(rawRow.items) ? rawRow.items : [];
      const items: MusicDiscoveryItem[] = [];
      for (const rawItem of rawItems) {
        const normalized = normalizeDiscoveryItem(rawItem);
        if (normalized) {
          items.push(normalized);
        }
      }

      if (items.length === 0) {
        continue;
      }

      rows.push({
        key,
        title,
        kind,
        items,
      });
    }

    const result: MusicForMeResponse = {
      configured: true,
      rows,
      setup: Array.isArray(payload) ? null : normalizeForMeSetup(payload.setup),
    };
    discoverCacheSet(cacheKey, result);
    return result;
  }

  async function refreshForMe(user: AuthUser): Promise<{ readonly ok: true }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    await ctx.requestJson<unknown>(user, '/api/discovery/for-me/refresh', {
      method: 'POST',
    });

    return { ok: true };
  }

  return {
    discover,
    discoverForMe,
    getForMeRowPage,
    refreshForMe,
  };
}
