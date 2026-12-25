import type { DiscoverLayoutRowPref } from '@homelobby/shared';
import type { FeedRowDensity } from '../components/ui/FeedRowFrame';
import type { DeclaredRowSlot } from './registryTypes';

export interface ProviderDeclaredSlot extends DeclaredRowSlot {
  readonly providerId: string;
}

export interface CachedRowSlot {
  readonly key: string;
  readonly title: string;
  readonly density: FeedRowDensity;
  readonly providerId: string | null;
}

export interface RowSlotSpec {
  readonly key: string;
  readonly title: string;
  readonly density: FeedRowDensity;
  readonly providerId: string | null;
}

export interface ResolvedRowMeta {
  readonly key: string;
  readonly title: string;
  readonly density?: FeedRowDensity;
  readonly providerId?: string | null;
}

export interface ComputeRowSlotsInput {
  /** Saved user preferences from `/api/account/discover-layout` (may be empty before fetch resolves). */
  readonly savedLayout: readonly DiscoverLayoutRowPref[];
  /** Slots declared by enabled providers, in provider registration order. */
  readonly declaredSlots: readonly ProviderDeclaredSlot[];
  /** Last resolved row order cached in localStorage for this user. */
  readonly cachedSlots: readonly CachedRowSlot[];
  /** Live rows already produced by settled providers. */
  readonly resolvedRows?: readonly ResolvedRowMeta[];
  /** Enabled provider ids; stale cached slots belonging to disabled providers are dropped. */
  readonly enabledProviderIds?: ReadonlySet<string>;
  /** Ordered enabled provider ids, used to interleave dynamic resolved rows into provider order. */
  readonly providerOrder?: readonly string[];
}

export interface RowSlotStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RowRect {
  readonly top: number;
  readonly bottom: number;
}

export type EmptyRowCollapsePlan =
  | { readonly mode: 'direct' }
  | { readonly mode: 'anchored'; readonly anchorKey: string | null };

const VALID_DENSITIES: ReadonlySet<string> = new Set<FeedRowDensity>(['poster', 'square', 'wide']);

function isFeedRowDensity(value: unknown): value is FeedRowDensity {
  return typeof value === 'string' && VALID_DENSITIES.has(value);
}

/** LocalStorage key for the last resolved Discover unified row order for a user. */
export function discoverRowsCacheKey(userId: number | null): string {
  return `homelobby:discover-rows:${userId === null ? 'anon' : String(userId)}`;
}

function defaultStorage(): RowSlotStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch (err: unknown) {
    console.warn('Discover row cache storage unavailable', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Reads the cached resolved Discover row slots for a user; returns empty array on missing or corrupt data. */
export function readCachedRowSlots(
  userId: number | null,
  storage: RowSlotStorage | null = defaultStorage(),
): CachedRowSlot[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(discoverRowsCacheKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: CachedRowSlot[] = [];
    for (const entry of parsed) {
      if (typeof entry === 'string') {
        const key = entry.trim();
        if (key.length > 0 && !seen.has(key)) {
          seen.add(key);
          out.push({ key, title: key, density: 'poster', providerId: null });
        }
        continue;
      }
      if (typeof entry !== 'object' || entry === null) continue;
      const rec = entry as Record<string, unknown>;
      const key = typeof rec['key'] === 'string' ? rec['key'].trim() : '';
      if (key.length === 0 || seen.has(key)) continue;
      const title =
        typeof rec['title'] === 'string' && rec['title'].trim().length > 0 ? rec['title'] : key;
      const density: FeedRowDensity = isFeedRowDensity(rec['density']) ? rec['density'] : 'poster';
      const providerId = typeof rec['providerId'] === 'string' ? rec['providerId'] : null;
      seen.add(key);
      out.push({ key, title, density, providerId });
    }
    return out;
  } catch (err: unknown) {
    console.warn('Could not read Discover row order cache', err instanceof Error ? err.message : err);
    return [];
  }
}

/** Persists the resolved Discover row order for a user so the next first paint renders skeletons in final order. */
export function writeCachedRowSlots(
  userId: number | null,
  slots: readonly CachedRowSlot[],
  storage: RowSlotStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(discoverRowsCacheKey(userId), JSON.stringify(slots));
  } catch (err: unknown) {
    console.warn('Could not write Discover row order cache', err instanceof Error ? err.message : err);
  }
}

/**
 * Resolves the ordered list of Discover row slots from saved layout preferences,
 * provider-declared slots, cached last-visit order, and any already-resolved rows.
 *
 * Precedence:
 * 1. Hidden keys in `savedLayout` are always excluded.
 * 2. When `cachedSlots` is present (warm load), pending slots follow the cached subset
 *    filtered to enabled providers (plus any non-hidden keys explicitly present in
 *    `savedLayout` or already resolved), avoiding unnecessary skeletons for empty rows.
 * 3. When `cachedSlots` is empty (cold load), pending slots come from `declaredSlots`
 *    where `likelyPresent !== false` (optional per-user rows wait until they resolve with items).
 * 4. Ordering follows `savedLayout` first, then `cachedSlots`, then `declaredSlots` /
 *    `resolvedRows` interleaved in `providerOrder`.
 */
export function computeRowSlots({
  savedLayout,
  declaredSlots,
  cachedSlots,
  resolvedRows = [],
  enabledProviderIds,
  providerOrder,
}: ComputeRowSlotsInput): RowSlotSpec[] {
  const hiddenKeys = new Set<string>();
  for (const pref of savedLayout) {
    if (pref.hidden) {
      hiddenKeys.add(pref.key);
    }
  }

  const validCached = cachedSlots.filter(
    (slot) =>
      slot.providerId === null ||
      enabledProviderIds === undefined ||
      enabledProviderIds.has(slot.providerId),
  );

  const metaByKey = new Map<string, RowSlotSpec>();
  for (const slot of validCached) {
    metaByKey.set(slot.key, slot);
  }
  for (const slot of declaredSlots) {
    metaByKey.set(slot.key, {
      key: slot.key,
      title: slot.title,
      density: slot.density,
      providerId: slot.providerId,
    });
  }
  for (const row of resolvedRows) {
    const existing = metaByKey.get(row.key);
    metaByKey.set(row.key, {
      key: row.key,
      title: row.title,
      density: row.density ?? existing?.density ?? 'poster',
      providerId: row.providerId !== undefined ? row.providerId : (existing?.providerId ?? null),
    });
  }

  const declaredKeySet = new Set(declaredSlots.map((slot) => slot.key));
  const candidateKeys = new Set<string>();

  if (validCached.length > 0) {
    for (const slot of validCached) {
      if (!hiddenKeys.has(slot.key)) {
        candidateKeys.add(slot.key);
      }
    }
    for (const pref of savedLayout) {
      if (!pref.hidden && declaredKeySet.has(pref.key)) {
        candidateKeys.add(pref.key);
      }
    }
  } else {
    for (const slot of declaredSlots) {
      if (!hiddenKeys.has(slot.key) && slot.likelyPresent !== false) {
        candidateKeys.add(slot.key);
      }
    }
  }

  for (const row of resolvedRows) {
    if (!hiddenKeys.has(row.key)) {
      candidateKeys.add(row.key);
    }
  }

  const emitted = new Set<string>();
  const ordered: RowSlotSpec[] = [];

  const emitKey = (key: string): void => {
    if (emitted.has(key) || !candidateKeys.has(key)) return;
    const spec = metaByKey.get(key);
    if (!spec) return;
    emitted.add(key);
    ordered.push(spec);
  };

  // 1. Saved layout order wins whenever present.
  for (const pref of savedLayout) {
    if (!pref.hidden) {
      emitKey(pref.key);
    }
  }

  // 2. Last-visit cached order preserves settled layout before savedLayout arrives.
  for (const slot of validCached) {
    emitKey(slot.key);
  }

  // 3. Remaining declared & resolved rows follow provider order (interleaving dynamic rows
  // like music-* or seerr_* right at their owning provider's position).
  if (providerOrder && providerOrder.length > 0) {
    for (const providerId of providerOrder) {
      for (const slot of declaredSlots) {
        if (slot.providerId === providerId) emitKey(slot.key);
      }
      for (const row of resolvedRows) {
        if (row.providerId === providerId) emitKey(row.key);
      }
    }
  }

  for (const slot of declaredSlots) {
    emitKey(slot.key);
  }
  for (const row of resolvedRows) {
    emitKey(row.key);
  }

  return ordered;
}

/**
 * Decides how an empty pending row slot should collapse without shifting visible content:
 * - Strictly below the scroll viewport (`rowRect.top >= viewport.bottom`): collapse directly.
 * - In or above the viewport: collapse inside `keepInView` anchored on the first visible
 *   non-collapsing row.
 */
export function planEmptyRowCollapse(
  collapsingKey: string,
  orderedKeys: readonly string[],
  rects: ReadonlyMap<string, RowRect>,
  viewport: RowRect,
  collapsingKeys: ReadonlySet<string> = new Set([collapsingKey]),
): EmptyRowCollapsePlan {
  const target = rects.get(collapsingKey);
  if (!target || target.top >= viewport.bottom) {
    return { mode: 'direct' };
  }
  for (const key of orderedKeys) {
    if (collapsingKeys.has(key)) continue;
    const rect = rects.get(key);
    if (!rect) continue;
    if (rect.bottom > viewport.top && rect.top < viewport.bottom) {
      return { mode: 'anchored', anchorKey: key };
    }
  }
  return { mode: 'anchored', anchorKey: null };
}
