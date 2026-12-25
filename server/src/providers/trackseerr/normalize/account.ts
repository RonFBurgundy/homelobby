import type {
  ArtistSuggestion,
  FavoriteArtist,
  FavoriteArtistsResponse,
  FavoriteRatingStatus,
  RatingServer,
  TrackseerrAutoApprove,
  TrackseerrQuota,
  TrackseerrScrobbleConfig,
} from '@homelobby/shared';
import { asRec, asStr, nonNegInt } from './common.js';

export function normalizeQuota(raw: unknown): TrackseerrQuota | null {
  const q = asRec(raw);
  if (!q) {
    return null;
  }
  const used = asRec(q['used']);
  const windowDays = nonNegInt(q['window_days']);
  return {
    tracks: nonNegInt(q['tracks']),
    albums: nonNegInt(q['albums']),
    discographies: nonNegInt(q['discographies']),
    windowDays: windowDays !== null && windowDays >= 1 ? windowDays : 1,
    used: {
      tracks: nonNegInt(used?.['tracks']) ?? 0,
      albums: nonNegInt(used?.['albums']) ?? 0,
      discographies: nonNegInt(used?.['discographies']) ?? 0,
    },
  };
}

export function normalizeAutoApprove(raw: unknown): TrackseerrAutoApprove | null {
  const a = asRec(raw);
  if (!a) {
    return null;
  }
  return {
    tracks: a['tracks'] === true,
    albums: a['albums'] === true,
    discographies: a['discographies'] === true,
  };
}

export function normalizeFavoriteArtist(raw: unknown): FavoriteArtist | null {
  const a = asRec(raw);
  if (!a || typeof a['name'] !== 'string') {
    return null;
  }
  const name = a['name'].trim();
  if (name.length === 0 || name.length > 200) {
    return null;
  }
  const rating = nonNegInt(a['rating']);
  return {
    name,
    deezerId: typeof a['deezer_id'] === 'string' ? a['deezer_id'].slice(0, 64) : '',
    imageUrl: typeof a['image_url'] === 'string' ? a['image_url'].slice(0, 1000) : '',
    rating: rating !== null && rating >= 1 && rating <= 5 ? rating : 5,
  };
}

export function normalizeRatingServer(raw: unknown): RatingServer | null {
  const r = asRec(raw);
  if (!r || typeof r['server_id'] !== 'string' || r['server_id'].length === 0) {
    return null;
  }
  return {
    serverId: r['server_id'],
    name: typeof r['name'] === 'string' ? r['name'] : '',
    kind: typeof r['kind'] === 'string' ? r['kind'] : '',
    stars: r['stars'] === true,
  };
}

export function normalizeFavoriteArtistsPayload(raw: unknown): FavoriteArtistsResponse {
  const p = asRec(raw) ?? {};
  const artists: FavoriteArtist[] = [];
  for (const item of Array.isArray(p['artists']) ? p['artists'] : []) {
    const n = normalizeFavoriteArtist(item);
    if (n) {
      artists.push(n);
    }
  }
  const ratingServers: RatingServer[] = [];
  for (const item of Array.isArray(p['rating_servers']) ? p['rating_servers'] : []) {
    const n = normalizeRatingServer(item);
    if (n) {
      ratingServers.push(n);
    }
  }
  return {
    configured: true,
    accountLinked: true,
    artists,
    onboardingDone: p['onboarding_done'] === true,
    shareRatings: p['share_ratings'] === true,
    ratingServers,
  };
}

const RATING_STATUSES: ReadonlySet<string> = new Set([
  'sent',
  'not_on_server',
  'no_account',
  'failed',
]);

export function normalizeRatingStatus(raw: unknown): FavoriteRatingStatus | null {
  const r = asRec(raw);
  if (!r || typeof r['artist_name'] !== 'string' || typeof r['server_id'] !== 'string') {
    return null;
  }
  const status = r['status'];
  const rating = nonNegInt(r['rating']);
  if (typeof status !== 'string' || !RATING_STATUSES.has(status) || rating === null) {
    return null;
  }
  return {
    artistName: r['artist_name'],
    serverId: r['server_id'],
    status: status as FavoriteRatingStatus['status'],
    detail: typeof r['detail'] === 'string' ? r['detail'] : '',
    rating,
    updatedAt: typeof r['updated_at'] === 'string' ? r['updated_at'] : '',
  };
}

export function normalizeArtistSuggestion(raw: unknown): ArtistSuggestion | null {
  const a = asRec(raw);
  if (!a || typeof a['name'] !== 'string' || a['name'].trim().length === 0) {
    return null;
  }
  return {
    name: a['name'].trim(),
    deezerId: typeof a['deezer_id'] === 'string' ? a['deezer_id'] : '',
    imageUrl: typeof a['image_url'] === 'string' ? a['image_url'] : '',
  };
}

export function normalizeScrobbleConfig(
  raw: Record<string, unknown> | null | undefined,
): TrackseerrScrobbleConfig {
  return {
    scrobblingEnabled: raw?.['scrobbling_enabled'] === true || raw?.['scrobblingEnabled'] === true,
    lastfmConnected: raw?.['lastfm_connected'] === true || raw?.['lastfmConnected'] === true,
    lastfmUsername: asStr(raw?.['lastfm_username'] ?? raw?.['lastfmUsername']),
    listenbrainzConnected:
      raw?.['listenbrainz_connected'] === true || raw?.['listenbrainzConnected'] === true,
    listenbrainzUsername: asStr(raw?.['listenbrainz_username'] ?? raw?.['listenbrainzUsername']),
  };
}
