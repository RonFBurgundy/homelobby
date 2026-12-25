import type {
  ArtistSuggestion,
  AuthUser,
  FavoriteArtistsResponse,
  FavoriteArtistsUpdate,
  FavoriteRatingStatus,
  MusicAccountResponse,
  MusicPlaylistsResponse,
  MusicRequestsListResponse,
  TrackseerrAutoApprove,
  TrackseerrListensResponse,
  TrackseerrQuota,
  TrackseerrScrobbleConfig,
  TrackseerrScrobbleConfigUpdate,
} from '@homelobby/shared';
import type { AccountLinkResult } from '../types.js';
import {
  TrackseerrAccountMissingError,
  TrackseerrHttpError,
  TrackseerrProvisioningUnavailableError,
} from './errors.js';
import {
  normalizeArtistSuggestion,
  normalizeAutoApprove,
  normalizeFavoriteArtistsPayload,
  normalizeQuota,
  normalizeRatingStatus,
  normalizeScrobbleConfig,
} from './normalize/account.js';
import { asRec } from './normalize/common.js';
import type { TrackseerrContext } from './transport.js';

export interface TrackseerrAccountDeps {
  listRequests(user: AuthUser): Promise<MusicRequestsListResponse>;
  listPlaylists(user: AuthUser): Promise<MusicPlaylistsResponse>;
}

/** TrackSeerr accounts are keyed by the Plex user id; no separate upstream id is exposed. */
function trackseerrIdentity(
  user: AuthUser,
  plexId: string,
): NonNullable<AccountLinkResult['identity']> {
  return {
    externalId: plexId,
    username: user.username,
    ...(user.email ? { email: user.email } : {}),
  };
}

function unconfiguredFavorites(): FavoriteArtistsResponse {
  return {
    configured: false,
    accountLinked: false,
    artists: [],
    onboardingDone: true,
    shareRatings: false,
    ratingServers: [],
  };
}

export function createTrackseerrAccount(ctx: TrackseerrContext, deps: TrackseerrAccountDeps) {
  async function getAccountSummary(user: AuthUser): Promise<MusicAccountResponse> {
    if (!ctx.isConfigured || ctx.linkedPlexId(user) === null) {
      return {
        configured: false,
        trackseerrUrl: null,
        username: user.username,
        plexUserId: user.plexUserId,
        accountApiAvailable: false,
        totalRequests: 0,
        availableRequests: 0,
        pendingRequests: 0,
        playlistCount: 0,
      };
    }

    const [requestsResult, playlistsResult, accountProbeResult] = await Promise.allSettled([
      deps.listRequests(user),
      deps.listPlaylists(user),
      ctx.requestRaw(user, '/api/account'),
    ]);

    const requests = requestsResult.status === 'fulfilled' ? requestsResult.value.requests : [];
    const playlists = playlistsResult.status === 'fulfilled' ? playlistsResult.value.playlists : [];

    let accountApiAvailable = false;
    if (accountProbeResult.status === 'fulfilled') {
      const status = accountProbeResult.value.status;
      if (status !== 401 && status !== 403 && status !== 404 && accountProbeResult.value.ok) {
        accountApiAvailable = true;
      }
    }

    const totalRequests = requests.length;
    const availableRequests = requests.filter((r) => r.status === 'available').length;
    const pendingRequests = requests.filter(
      (r) =>
        r.status === 'pending' ||
        r.status === 'approved' ||
        r.status === 'downloading' ||
        r.status === 'processing' ||
        r.status === 'requested',
    ).length;

    return {
      configured: true,
      trackseerrUrl: ctx.trimmedUrl || null,
      username: user.username,
      plexUserId: user.plexUserId,
      accountApiAvailable,
      totalRequests,
      availableRequests,
      pendingRequests,
      playlistCount: playlists.length,
    };
  }

  async function getScrobbleConfig(
    user?: AuthUser,
    opts?: { readonly signal?: AbortSignal | undefined },
  ): Promise<TrackseerrScrobbleConfig | null> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return null;
    }
    const payload = await ctx.requestJson<Record<string, unknown>>(
      ctx.resolveUser(user),
      '/api/scrobbles/config',
      { signal: opts?.signal },
    );
    return normalizeScrobbleConfig(payload);
  }

  async function listListens(
    user: AuthUser,
    page: { readonly limit: number; readonly offset: number },
  ): Promise<TrackseerrListensResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, items: [], hasMore: false };
    }
    const limit = Math.min(50, Math.max(1, Math.floor(page.limit)));
    const offset = Math.max(0, Math.floor(page.offset));
    // Never forward a user_id: the upstream scopes to the calling user (X-Api-User).
    const payload = await ctx.requestJson<unknown>(
      ctx.resolveUser(user),
      '/api/scrobbles/listens',
      {
        searchParams: { limit: String(limit + 1), offset: String(offset) },
      },
    );
    const rows = Array.isArray(payload) ? payload : [];
    const str = (v: unknown): string => (typeof v === 'string' ? v : '');
    const items = rows
      .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
      .slice(0, limit)
      .map((r) => ({
        id: String(r['id'] ?? ''),
        artist: str(r['artist']),
        title: str(r['title']),
        album: typeof r['album'] === 'string' && r['album'].length > 0 ? r['album'] : null,
        playedAt: str(r['played_at']),
        source: str(r['source']),
        lastfmStatus: str(r['lastfm_status']),
        listenbrainzStatus: str(r['listenbrainz_status']),
      }));
    return { configured: true, items, hasMore: rows.length > limit };
  }

  async function updateScrobbleConfig(
    patch: TrackseerrScrobbleConfigUpdate,
    user?: AuthUser,
  ): Promise<TrackseerrScrobbleConfig> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const body: Record<string, unknown> = {};
    if (patch.scrobblingEnabled !== undefined) {
      body['scrobbling_enabled'] = patch.scrobblingEnabled;
    }
    if (patch.listenbrainzToken !== undefined) {
      body['listenbrainz_token'] = patch.listenbrainzToken;
    }
    if (patch.unlinkLastfm !== undefined) {
      body['unlink_lastfm'] = patch.unlinkLastfm;
    }

    const payload = await ctx.requestJson<Record<string, unknown>>(
      ctx.resolveUser(user),
      '/api/scrobbles/config',
      {
        method: 'PUT',
        body,
      },
    );
    return normalizeScrobbleConfig(payload);
  }

  async function getAccount(
    user: AuthUser,
  ): Promise<{
    readonly quota: TrackseerrQuota | null;
    readonly autoApprove: TrackseerrAutoApprove | null;
  }> {
    if (!ctx.isConfigured || ctx.linkedPlexId(user) === null) {
      return { quota: null, autoApprove: null };
    }
    const payload = asRec(await ctx.requestJson<unknown>(user, '/api/account'));
    return {
      quota: normalizeQuota(payload?.['quotas']),
      autoApprove: normalizeAutoApprove(payload?.['auto_approve']),
    };
  }

  async function provisionMissingAccount(
    user: AuthUser,
    plexId: string,
  ): Promise<AccountLinkResult> {
    try {
      const outcome = await ctx.provisionPlexUser(user);
      await getAccount(user);
      return {
        service: 'trackseerr',
        status: outcome === 'created' ? 'created' : 'linked',
        identity: trackseerrIdentity(user, plexId),
      };
    } catch (error) {
      if (error instanceof TrackseerrProvisioningUnavailableError) {
        return { service: 'trackseerr', status: 'missing', detail: error.message };
      }
      if (error instanceof TrackseerrHttpError) {
        if (error.status === 409) {
          return {
            service: 'trackseerr',
            status: 'failed',
            detail: 'TrackSeerr username belongs to another or removed account',
          };
        }
        if (error.status === 404 || error.status === 405) {
          return {
            service: 'trackseerr',
            status: 'missing',
            detail: 'TrackSeerr does not support account creation yet',
          };
        }
      }
      return {
        service: 'trackseerr',
        status: 'failed',
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async function ensureAccount(user: AuthUser): Promise<AccountLinkResult> {
    if (!ctx.isConfigured) {
      return { service: 'trackseerr', status: 'unavailable' };
    }
    const plexId = ctx.linkedPlexId(user);
    if (plexId === null) {
      return { service: 'trackseerr', status: 'unavailable', detail: 'No Plex account linked' };
    }
    try {
      await getAccount(user);
      return {
        service: 'trackseerr',
        status: 'linked',
        identity: trackseerrIdentity(user, plexId),
      };
    } catch (error) {
      if (error instanceof TrackseerrAccountMissingError) {
        return provisionMissingAccount(user, plexId);
      }
      return {
        service: 'trackseerr',
        status: 'failed',
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async function getFavoriteArtists(
    user: AuthUser,
    opts?: { readonly signal?: AbortSignal | undefined },
  ): Promise<FavoriteArtistsResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return unconfiguredFavorites();
    }
    return normalizeFavoriteArtistsPayload(
      await ctx.requestJson<unknown>(user, '/api/account/favorite-artists', {
        signal: opts?.signal,
      }),
    );
  }

  async function putFavoriteArtists(
    user: AuthUser,
    update: FavoriteArtistsUpdate,
  ): Promise<FavoriteArtistsResponse> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const body: Record<string, unknown> = {
      artists: update.artists.map((a) => ({
        name: a.name,
        deezer_id: a.deezerId ?? '',
        image_url: a.imageUrl ?? '',
        rating: a.rating ?? 5,
      })),
    };
    if (update.shareRatings !== undefined) {
      body['share_ratings'] = update.shareRatings;
    }
    return normalizeFavoriteArtistsPayload(
      await ctx.requestJson<unknown>(user, '/api/account/favorite-artists', {
        method: 'PUT',
        body,
      }),
    );
  }

  async function skipOnboarding(user: AuthUser): Promise<FavoriteArtistsResponse> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    return normalizeFavoriteArtistsPayload(
      await ctx.requestJson<unknown>(user, '/api/account/onboarding/skip', { method: 'POST' }),
    );
  }

  async function getArtistSuggestions(
    user: AuthUser,
    params: { readonly q?: string; readonly seeds?: readonly string[] },
  ): Promise<ArtistSuggestion[]> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return [];
    }
    const q = (params.q ?? '').trim().slice(0, 200);
    const seeds = (params.seeds ?? [])
      .map((seed) => seed.trim().slice(0, 200))
      .filter((seed) => seed.length > 0)
      .slice(0, 10);
    const payload = await ctx.requestJson<unknown>(
      user,
      '/api/account/favorite-artists/suggestions',
      {
        ...(q.length > 0 ? { searchParams: { q } } : {}),
        ...(seeds.length > 0
          ? { searchParamsMulti: seeds.map((seed) => ['seed', seed] as const) }
          : {}),
      },
    );
    const items: ArtistSuggestion[] = [];
    for (const raw of Array.isArray(payload) ? payload : []) {
      const n = normalizeArtistSuggestion(raw);
      if (n) {
        items.push(n);
      }
    }
    return items;
  }

  async function getFavoriteRatings(user: AuthUser): Promise<FavoriteRatingStatus[]> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return [];
    }
    const payload = await ctx.requestJson<unknown>(user, '/api/account/favorite-artists/ratings');
    const items: FavoriteRatingStatus[] = [];
    for (const raw of Array.isArray(payload) ? payload : []) {
      const n = normalizeRatingStatus(raw);
      if (n) {
        items.push(n);
      }
    }
    return items;
  }

  return {
    getAccountSummary,
    getScrobbleConfig,
    listListens,
    updateScrobbleConfig,
    getAccount,
    ensureAccount,
    getFavoriteArtists,
    putFavoriteArtists,
    skipOnboarding,
    getArtistSuggestions,
    getFavoriteRatings,
  };
}
