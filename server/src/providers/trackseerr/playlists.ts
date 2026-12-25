import type {
  AuthUser,
  CreateMusicPlaylistRequest,
  MusicPlaylist,
  MusicPlaylistsResponse,
  MusicPlaylistTrack,
  MusicPlaylistTracksResponse,
  PlexPlaylistItem,
  PlexPlaylistItemsResponse,
  PlexPlaylistsResponse,
  PlexPlaylistSummary,
} from '@homelobby/shared';
import { TrackseerrHttpError } from './errors.js';
import { normalizeTrackseerrCoverUrl, optionalCount } from './normalize/common.js';
import {
  normalizePlaylist,
  parseTracksJson,
  toPlaylistTrack,
  type RawTrackseerrPlaylist,
  type RawTrackseerrPlaylistTrack,
  type RawTrackseerrPlaylistTracksEnvelope,
} from './normalize/playlists.js';
import type { TrackseerrContext } from './transport.js';

const PLEX_RATING_KEY_RE = /^[0-9]{1,20}$/;
const PLEX_PLAYLIST_ITEM_CAP = 500;
const PLAYLIST_ID_RE = /^[a-zA-Z0-9_:-]{1,120}$/;

function asNonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

export function createTrackseerrPlaylists(ctx: TrackseerrContext) {
  async function fetchRawPlaylists(user: AuthUser): Promise<RawTrackseerrPlaylist[]> {
    const payload = await ctx.requestJson<
      RawTrackseerrPlaylist[] | { readonly playlists?: RawTrackseerrPlaylist[] }
    >(user, '/api/playlists');
    return Array.isArray(payload)
      ? payload
      : Array.isArray(payload.playlists)
        ? payload.playlists
        : [];
  }

  async function listPlaylists(user: AuthUser): Promise<MusicPlaylistsResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return {
        configured: false,
        playlists: [],
        trackseerrUrl: null,
      };
    }

    const rawPlaylists = await fetchRawPlaylists(user);
    const playlists: MusicPlaylist[] = [];

    for (const raw of rawPlaylists) {
      const normalized = normalizePlaylist(raw, ctx.logger);
      if (normalized) {
        playlists.push(normalized);
      }
    }

    return {
      configured: true,
      playlists,
      trackseerrUrl: ctx.trimmedUrl || null,
    };
  }

  async function getPlaylistTracks(
    user: AuthUser,
    playlistId: string,
  ): Promise<MusicPlaylistTracksResponse> {
    if (!PLAYLIST_ID_RE.test(playlistId)) {
      throw new Error('Invalid playlist ID');
    }
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return {
        playlistId,
        tracks: [],
        total: null,
        missing: null,
        synced: null,
      };
    }

    try {
      const payload = await ctx.requestJson<
        RawTrackseerrPlaylistTrack[] | RawTrackseerrPlaylistTracksEnvelope
      >(user, `/api/playlists/${encodeURIComponent(playlistId)}/tracks`);

      const envelope: RawTrackseerrPlaylistTracksEnvelope = Array.isArray(payload) ? {} : payload;
      const rawTracks = Array.isArray(payload)
        ? payload
        : Array.isArray(payload.tracks)
          ? payload.tracks
          : [];

      const tracks: MusicPlaylistTrack[] = [];
      for (const raw of rawTracks) {
        const title = typeof raw.title === 'string' ? raw.title.trim() : '';
        if (title.length === 0) {
          continue;
        }
        tracks.push(toPlaylistTrack(raw, title));
      }

      if (tracks.length > 0) {
        return {
          playlistId,
          tracks,
          total: optionalCount(envelope.total),
          missing: optionalCount(envelope.missing),
          synced: typeof envelope.synced === 'boolean' ? envelope.synced : null,
        };
      }
    } catch (err) {
      // Fall back to tracks_json from GET /api/playlists
      ctx.logger?.warn?.(
        {
          playlistId,
          err: err instanceof Error ? err.message : 'Unknown error',
        },
        'TrackSeerr playlist tracks fetch failed, using stored snapshot',
      );
    }

    const rawPlaylists = await fetchRawPlaylists(user);
    const matching = rawPlaylists.find(
      (p) => p.id !== undefined && p.id !== null && String(p.id).trim() === playlistId,
    );
    const fallbackTracks = matching ? parseTracksJson(matching.tracks_json, ctx.logger) : [];

    return {
      playlistId,
      tracks: fallbackTracks,
      total: null,
      missing: null,
      synced: null,
    };
  }

  async function createPlaylist(
    user: AuthUser,
    input: CreateMusicPlaylistRequest,
  ): Promise<MusicPlaylist> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    const payload = await ctx.requestJson<
      RawTrackseerrPlaylist | { readonly playlist?: RawTrackseerrPlaylist }
    >(user, '/api/playlists', {
      method: 'POST',
      body: {
        url_or_id: input.urlOrId,
        ...(input.service ? { service: input.service } : {}),
      },
    });

    const raw =
      'playlist' in payload && payload.playlist
        ? payload.playlist
        : (payload as RawTrackseerrPlaylist);
    const normalized = normalizePlaylist(raw, ctx.logger);
    if (!normalized) {
      throw new Error('Invalid playlist response from TrackSeerr');
    }
    return normalized;
  }

  async function setPlaylistEnabled(
    user: AuthUser,
    playlistId: string,
    enabled: boolean,
  ): Promise<{ readonly ok: true; readonly enabled: boolean }> {
    if (!PLAYLIST_ID_RE.test(playlistId)) {
      throw new Error('Invalid playlist ID');
    }
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    await ctx.requestJson<unknown>(
      user,
      `/api/playlists/${encodeURIComponent(playlistId)}/enabled`,
      {
        method: 'PUT',
        body: { enabled },
      },
    );

    return { ok: true, enabled };
  }

  async function deletePlaylist(
    user: AuthUser,
    playlistId: string,
  ): Promise<{ readonly ok: true }> {
    if (!PLAYLIST_ID_RE.test(playlistId)) {
      throw new Error('Invalid playlist ID');
    }
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    await ctx.requestJson<unknown>(user, `/api/playlists/${encodeURIComponent(playlistId)}`, {
      method: 'DELETE',
    });

    return { ok: true };
  }

  async function listPlexPlaylists(user: AuthUser): Promise<PlexPlaylistsResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, playlists: [] };
    }
    // Own playlists only: never send the admin-only `user` or `include_ignored` params.
    let payload: unknown;
    try {
      payload = await ctx.requestJson<unknown>(user, '/api/plex-playlists');
    } catch (err) {
      if (err instanceof TrackseerrHttpError && err.status === 503) {
        return { configured: false, playlists: [] };
      }
      throw err;
    }
    const rows = Array.isArray(payload) ? payload : [];
    const playlists: PlexPlaylistSummary[] = [];
    for (const row of rows) {
      if (typeof row !== 'object' || row === null) {
        continue;
      }
      const raw = row as Record<string, unknown>;
      const ratingKey =
        raw.rating_key === undefined || raw.rating_key === null
          ? ''
          : String(raw.rating_key).trim();
      if (!PLEX_RATING_KEY_RE.test(ratingKey)) {
        continue;
      }
      playlists.push({
        ratingKey,
        title: typeof raw.title === 'string' ? raw.title.trim() : '',
        kind: typeof raw.kind === 'string' ? raw.kind : 'regular',
        trackCount: asNonNegativeInt(raw.track_count),
        durationMs: asNonNegativeInt(raw.duration_ms),
        // Only TrackSeerr-relative paths we can proxy; raw Plex URLs carry tokens.
        thumbUrl: normalizeTrackseerrCoverUrl(
          typeof raw.thumb_url === 'string' && raw.thumb_url.startsWith('/') ? raw.thumb_url : null,
        ),
        updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : null,
      });
    }
    return { configured: true, playlists };
  }

  async function getPlexPlaylistItems(
    user: AuthUser,
    ratingKey: string,
  ): Promise<PlexPlaylistItemsResponse> {
    if (!PLEX_RATING_KEY_RE.test(ratingKey)) {
      throw new Error('Invalid playlist key');
    }
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { items: [] };
    }
    const payload = await ctx.requestJson<unknown>(
      user,
      `/api/plex-playlists/${encodeURIComponent(ratingKey)}/items`,
    );
    const rows = Array.isArray(payload) ? payload : [];
    const items: PlexPlaylistItem[] = [];
    for (const row of rows) {
      if (items.length >= PLEX_PLAYLIST_ITEM_CAP) {
        break;
      }
      if (typeof row !== 'object' || row === null) {
        continue;
      }
      const raw = row as Record<string, unknown>;
      const title = typeof raw.title === 'string' ? raw.title.trim() : '';
      if (title.length === 0) {
        continue;
      }
      items.push({
        id:
          raw.playlist_item_id !== undefined && raw.playlist_item_id !== null
            ? String(raw.playlist_item_id)
            : String(items.length),
        title,
        artist: typeof raw.artist === 'string' ? raw.artist.trim() : '',
        album: typeof raw.album === 'string' ? raw.album.trim() : '',
        durationMs: asNonNegativeInt(raw.duration_ms),
      });
    }
    return { items };
  }

  return {
    listPlaylists,
    getPlaylistTracks,
    createPlaylist,
    setPlaylistEnabled,
    deletePlaylist,
    listPlexPlaylists,
    getPlexPlaylistItems,
  };
}
