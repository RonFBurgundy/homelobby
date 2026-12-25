export interface SeerrSkeletonRail {
  readonly key: string;
  readonly title: string;
}

export interface SeerrRailStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const DEFAULT_SEERR_SKELETON_RAILS: Readonly<
  Record<'movie' | 'tv', readonly SeerrSkeletonRail[]>
> = {
  movie: [
    { key: 'trending-movie', title: 'Trending movies' },
    { key: 'movies', title: 'Popular movies' },
    { key: 'upcoming_movies', title: 'Upcoming movies' },
  ],
  tv: [
    { key: 'trending-tv', title: 'Trending TV' },
    { key: 'tv', title: 'Popular TV' },
    { key: 'upcoming_tv', title: 'Upcoming TV' },
  ],
};

/** LocalStorage key for the last resolved Seerr discovery rail list per user and media type. */
export function seerrRailsCacheKey(userId: number | null, mediaType: 'movie' | 'tv'): string {
  return `homelobby:seerr-rails:${userId === null ? 'anon' : String(userId)}:${mediaType}`;
}

function defaultStorage(): SeerrRailStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch (err: unknown) {
    console.warn('Seerr rails cache storage unavailable', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Reads the cached Seerr Movies/TV rail list; returns empty array on missing or corrupt data. */
export function readCachedSeerrRails(
  userId: number | null,
  mediaType: 'movie' | 'tv',
  storage: SeerrRailStorage | null = defaultStorage(),
): SeerrSkeletonRail[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(seerrRailsCacheKey(userId, mediaType));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: SeerrSkeletonRail[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) continue;
      const rec = entry as Record<string, unknown>;
      const key = typeof rec['key'] === 'string' ? rec['key'].trim() : '';
      if (key.length === 0 || seen.has(key)) continue;
      const title =
        typeof rec['title'] === 'string' && rec['title'].trim().length > 0 ? rec['title'] : key;
      seen.add(key);
      out.push({ key, title });
    }
    return out;
  } catch (err: unknown) {
    console.warn('Could not read Seerr rails cache', err instanceof Error ? err.message : err);
    return [];
  }
}

/** Persists the resolved Seerr Movies/TV rail list so warm visits paint matching skeleton rails. */
export function writeCachedSeerrRails(
  userId: number | null,
  mediaType: 'movie' | 'tv',
  rails: readonly SeerrSkeletonRail[],
  storage: SeerrRailStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const normalized = rails.map((rail) => ({ key: rail.key, title: rail.title }));
    storage.setItem(seerrRailsCacheKey(userId, mediaType), JSON.stringify(normalized));
  } catch (err: unknown) {
    console.warn('Could not write Seerr rails cache', err instanceof Error ? err.message : err);
  }
}

export interface ResolveSeerrSkeletonRailsInput {
  readonly mediaType: 'movie' | 'tv';
  readonly cachedRails: readonly SeerrSkeletonRail[];
  readonly knownRows?: readonly SeerrSkeletonRail[];
}

/**
 * Resolves the Movies/TV skeleton rails in order of authority:
 * cached (last resolved visit) -> known (already-loaded row specs) -> default.
 */
export function resolveSeerrSkeletonRails({
  mediaType,
  cachedRails,
  knownRows = [],
}: ResolveSeerrSkeletonRailsInput): readonly SeerrSkeletonRail[] {
  if (cachedRails.length > 0) {
    return cachedRails;
  }
  if (knownRows.length > 0) {
    return knownRows.map((row) => ({ key: row.key, title: row.title }));
  }
  return DEFAULT_SEERR_SKELETON_RAILS[mediaType];
}
