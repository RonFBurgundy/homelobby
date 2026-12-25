import type {
  AuthUser,
  MusicArtistProfile,
  MusicDetailResponse,
  MusicDetailTrack,
  MusicDiscoveryItem,
} from '@homelobby/shared';
import { MIN_TRACKSEERR_SECRET_LENGTH } from '../../services/trackseerrGatewayAuth.js';
import { readImageResponse } from '../media.js';
import type { BookCoverPayload, MusicArtistProfileTarget } from '../types.js';
import {
  isAllowedCoverPath,
  normalizeOptionalString,
  normalizeTrackseerrCoverUrl,
} from './normalize/common.js';
import {
  normalizeDetailTrack,
  normalizeDiscoveryItem,
  type RawTrackseerrDetailResponse,
} from './normalize/discovery.js';
import { normalizeArtistProfile } from './normalize/profile.js';
import { TRACKSEERR_TIMEOUT_MS, type TrackseerrContext } from './transport.js';

const MAX_COVER_BYTES = 5 * 1024 * 1024;

export function createTrackseerrMedia(ctx: TrackseerrContext) {
  async function fetchCover(user: AuthUser, coverPath: string): Promise<BookCoverPayload | null> {
    if (!ctx.isConfigured || !isAllowedCoverPath(coverPath) || ctx.linkedPlexId(user) === null) {
      return null;
    }

    let targetUrl: URL;
    try {
      targetUrl = ctx.resolveValidatedUrl(coverPath);
    } catch (err) {
      ctx.logger?.debug?.(
        { errorName: err instanceof Error ? err.name : typeof err },
        'TrackSeerr cover path rejected by URL validation',
      );
      return null;
    }

    try {
      const sendCover = (mode: 'signed' | 'key'): Promise<Response> =>
        ctx.fetchImpl(targetUrl.toString(), {
          method: 'GET',
          headers: {
            Accept: 'image/*',
            ...ctx.buildAuthHeaders(user, 'GET', targetUrl, undefined, mode),
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(TRACKSEERR_TIMEOUT_MS),
        });
      const coverMode: 'signed' | 'key' =
        ctx.internalSecret.length < MIN_TRACKSEERR_SECRET_LENGTH || ctx.isKeyModeUser(user)
          ? 'key'
          : 'signed';
      let response = await sendCover(coverMode);
      if (await ctx.shouldRetryInKeyMode(user, response, coverMode)) {
        response = await sendCover('key');
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return null;
      }

      return await readImageResponse(response, MAX_COVER_BYTES);
    } catch (err) {
      ctx.logger?.debug?.(
        { errorName: err instanceof Error ? err.name : typeof err },
        'TrackSeerr cover fetch failed',
      );
      return null;
    }
  }

  async function getDetail(
    user: AuthUser,
    kind: 'album' | 'artist',
    id: string,
  ): Promise<MusicDetailResponse | null> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return null;
    }

    const trimmedId = id.trim();
    if (
      trimmedId.length === 0 ||
      trimmedId.length > 200 ||
      trimmedId.includes('..') ||
      trimmedId.includes('/') ||
      trimmedId.includes('\\')
    ) {
      return null;
    }

    const response = await ctx.requestRaw(
      user,
      `/api/discovery/${kind}/${encodeURIComponent(trimmedId)}`,
    );

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new Error(`TrackSeerr API error: HTTP ${response.status}`);
    }

    const payload = (await response.json()) as RawTrackseerrDetailResponse;
    const resolvedId =
      payload.id !== undefined && payload.id !== null
        ? String(payload.id).trim() || trimmedId
        : trimmedId;
    const title =
      normalizeOptionalString(payload.title) ?? normalizeOptionalString(payload.name) ?? resolvedId;

    const rawTracks =
      kind === 'album'
        ? Array.isArray(payload.tracks)
          ? payload.tracks
          : []
        : Array.isArray(payload.top_tracks)
          ? payload.top_tracks
          : Array.isArray(payload.tracks)
            ? payload.tracks
            : [];

    const tracks: MusicDetailTrack[] = [];
    for (const rawTrack of rawTracks) {
      const normalized = normalizeDetailTrack(rawTrack);
      if (normalized) {
        tracks.push(normalized);
      }
    }

    const artistDiscoveryId =
      normalizeOptionalString(payload.artist_discovery_id) ??
      normalizeOptionalString(payload.artist_id);

    const albums: MusicDiscoveryItem[] = [];
    if (kind === 'artist') {
      const seenAlbumIds = new Set<string>();
      for (const group of [payload.albums, payload.singles_eps, payload.compilations]) {
        if (!Array.isArray(group)) continue;
        for (const rawAlbum of group) {
          const normalized = normalizeDiscoveryItem(rawAlbum);
          if (normalized && !seenAlbumIds.has(normalized.id)) {
            seenAlbumIds.add(normalized.id);
            albums.push(normalized);
          }
        }
      }
    }

    return {
      kind,
      id: resolvedId,
      title,
      artist: normalizeOptionalString(payload.artist),
      coverUrl: normalizeTrackseerrCoverUrl(payload.cover_url),
      releaseDate: normalizeOptionalString(payload.release_date),
      status: typeof payload.status === 'string' ? payload.status : null,
      artistDiscoveryId,
      tracks,
      albums,
    };
  }

  async function getArtistProfile(
    user: AuthUser,
    target: MusicArtistProfileTarget,
  ): Promise<MusicArtistProfile | null> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return null;
    }

    const isDiscovery = 'discoveryId' in target;
    const trimmedId = (isDiscovery ? target.discoveryId : target.libraryArtistId).trim();
    if (
      trimmedId.length === 0 ||
      trimmedId.length > 200 ||
      trimmedId.includes('..') ||
      trimmedId.includes('/') ||
      trimmedId.includes('\\')
    ) {
      return null;
    }

    const response = await ctx.requestRaw(user, '/api/discovery/artist-profile', {
      searchParams: isDiscovery ? { discovery_id: trimmedId } : { library_artist_id: trimmedId },
    });

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new Error(`TrackSeerr API error: HTTP ${response.status}`);
    }

    return normalizeArtistProfile(await response.json());
  }

  return {
    fetchCover,
    getDetail,
    getArtistProfile,
  };
}
