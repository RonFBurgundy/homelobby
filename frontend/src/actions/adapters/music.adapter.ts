import { createElement } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  Check,
  ExternalLink,
  EyeOff,
  Plus,
  SlidersHorizontal,
  ThumbsDown,
  ThumbsUp,
  User,
} from 'lucide-react';
import {
  FEATURE_IDS,
  type MusicDetailTrack,
  type MusicLibraryAlbum,
  type MusicLibraryArtist,
  type MusicLibraryTrack,
  type MusicPlaylistTrack,
} from '@homelobby/shared';
import { favoriteArtistsStore } from '../../components/music/favoriteArtistsStore';
import {
  buildMusicDetailReport,
  buildMusicLibraryAlbumReport,
  buildMusicLibraryArtistReport,
  buildMusicLibraryTrackReport,
} from '../../components/views/issues/issuesRegistry';
import type { OverflowMenuItem } from '../../components/ui';
import { musicLibraryArtistFromAlbum, musicLibraryArtistRef, musicRef } from '../../detail';
import { runMusicTasteFeedback } from '../../discover/providers/musicTaste';
import { postMusicRequest } from '../../services/api';
import { cancelRequestAction, withCancelActions } from '../cancelAction';
import { isRecordOwnedByViewer } from '../ownership';
import type {
  MusicActionTargetInput,
  MusicDetailActionPayload,
  MusicDetailTrackActionPayload,
  MusicFeedbackKind,
  MusicLibraryAlbumActionPayload,
  MusicLibraryArtistActionPayload,
  MusicLibraryTrackActionPayload,
  MusicPlaylistTrackActionPayload,
} from '../targets';
import type {
  ActionAvailability,
  TitleActionAdapter,
  TitleActionContext,
  TitleActionItem,
  TitleActionSurface,
  TitleActionTarget,
} from '../types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isMusicDetailInput(value: unknown): value is MusicActionTargetInput {
  if (!isRecord(value)) return false;
  return (
    typeof value.kind === 'string' &&
    typeof value.id === 'string' &&
    typeof value.title === 'string'
  );
}

function isMusicDetailWrapper(value: unknown): value is MusicDetailActionPayload {
  return isRecord(value) && isMusicDetailInput(value.detail);
}

function isMusicDetailTrack(value: unknown): value is MusicDetailTrack {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string' && typeof value.title === 'string';
}

function isMusicDetailTrackPayload(value: unknown): value is MusicDetailTrackActionPayload {
  return (
    isRecord(value) &&
    isMusicDetailTrack(value.track) &&
    isMusicDetailInput(value.album)
  );
}

function isMusicPlaylistTrack(value: unknown): value is MusicPlaylistTrack {
  if (!isRecord(value)) return false;
  return (
    typeof value.title === 'string' &&
    typeof value.artist === 'string' &&
    typeof value.availability === 'string' &&
    typeof value.requestable === 'boolean'
  );
}

function isMusicPlaylistTrackPayload(value: unknown): value is MusicPlaylistTrackActionPayload {
  return (
    isRecord(value) &&
    typeof value.key === 'string' &&
    isMusicPlaylistTrack(value.track)
  );
}

function isMusicLibraryAlbum(value: unknown): value is MusicLibraryAlbum {
  if (!isRecord(value)) return false;
  return (
    typeof value.sourceId === 'string' &&
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    Array.isArray(value.genres) &&
    typeof value.trackCount === 'number'
  );
}

function isMusicLibraryArtist(value: unknown): value is MusicLibraryArtist {
  if (!isRecord(value)) return false;
  return (
    typeof value.sourceId === 'string' &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.albumCount === 'number'
  );
}

function isMusicLibraryTrack(value: unknown): value is MusicLibraryTrack {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string' && typeof value.title === 'string';
}

function unwrapLibraryAlbum(
  payload: unknown,
): MusicLibraryAlbumActionPayload | null {
  if (isMusicLibraryAlbum(payload)) {
    return { kind: 'music-library-album', album: payload };
  }
  if (
    isRecord(payload) &&
    payload.kind === 'music-library-album' &&
    isMusicLibraryAlbum(payload.album)
  ) {
    return payload as unknown as MusicLibraryAlbumActionPayload;
  }
  return null;
}

function unwrapLibraryArtist(
  payload: unknown,
): MusicLibraryArtistActionPayload | null {
  if (isMusicLibraryArtist(payload)) {
    return { kind: 'music-library-artist', artist: payload };
  }
  if (
    isRecord(payload) &&
    payload.kind === 'music-library-artist' &&
    isMusicLibraryArtist(payload.artist)
  ) {
    return payload as unknown as MusicLibraryArtistActionPayload;
  }
  return null;
}

function unwrapLibraryTrack(
  payload: unknown,
): MusicLibraryTrackActionPayload | null {
  if (isMusicLibraryTrack(payload)) {
    return { kind: 'music-library-track', track: payload };
  }
  if (
    isRecord(payload) &&
    payload.kind === 'music-library-track' &&
    isMusicLibraryTrack(payload.track)
  ) {
    return payload as unknown as MusicLibraryTrackActionPayload;
  }
  return null;
}

function capitalizeGenreLabel(genre: string): string {
  return genre.replace(
    /(^|[\s/-])(\p{L})/gu,
    (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`,
  );
}

interface MusicStatusInfo {
  readonly requestable: boolean;
  readonly label: string;
  readonly reason: string;
}

function resolveMusicStatus(status: string | null | undefined, inLibrary: boolean): MusicStatusInfo {
  const normalized = (status ?? '').toLowerCase();
  if (normalized === 'available' || normalized === 'in_library') {
    return { requestable: false, label: 'In library', reason: 'Already in your library' };
  }
  if (normalized === 'requested' || normalized === 'pending' || normalized === 'approved') {
    return { requestable: false, label: 'Requested', reason: 'Already requested' };
  }
  if (normalized === 'processing' || normalized === 'monitored' || normalized === 'collecting') {
    return {
      requestable: false,
      label: 'Processing',
      reason: 'Request is currently processing',
    };
  }
  if (normalized === 'partial') {
    return { requestable: true, label: 'Partial', reason: '' };
  }
  if (inLibrary) {
    return { requestable: false, label: 'In library', reason: 'Already in your library' };
  }
  return { requestable: true, label: '', reason: '' };
}

function buildTasteFeedbackAction(
  artistName: string,
  genres: readonly string[] | undefined,
  surfaces: readonly TitleActionSurface[],
  ctx: TitleActionContext,
  onFeedback?: (kind: MusicFeedbackKind, genre?: string) => void,
): TitleActionItem | null {
  const cleanName = artistName.trim();
  if (!cleanName) return null;
  if (!onFeedback && !ctx.csrfToken) return null;

  const dispatch = (kind: MusicFeedbackKind, genre?: string): void => {
    if (onFeedback) {
      onFeedback(kind, genre);
      return;
    }
    void runMusicTasteFeedback({
      kind,
      artistName: cleanName,
      ...(genre !== undefined ? { genre } : {}),
      userId: ctx.userId,
      csrfToken: ctx.csrfToken,
      toast: ctx.toast,
    });
  };

  const hideable = (genres ?? [])
    .map((g) => g.trim())
    .filter((g) => g.length > 0)
    .slice(0, 3);

  const menuItems: OverflowMenuItem[] = [
    {
      key: 'more_artist',
      label: `More like ${cleanName}`,
      icon: createElement(ThumbsUp, { className: 'h-3.5 w-3.5', 'aria-hidden': 'true' }),
      onSelect: () => dispatch('more_artist'),
    },
    {
      key: 'hide_artist',
      label: 'Not for me',
      title: `Hide ${cleanName} from Discover and mixes`,
      icon: createElement(ThumbsDown, { className: 'h-3.5 w-3.5', 'aria-hidden': 'true' }),
      onSelect: () => dispatch('hide_artist'),
    },
    ...hideable.map((genre) => ({
      key: `hide_genre:${genre}`,
      label: `Hide ${capitalizeGenreLabel(genre)}`,
      title: `Hide ${capitalizeGenreLabel(genre)} from Discover and mixes`,
      icon: createElement(EyeOff, { className: 'h-3.5 w-3.5', 'aria-hidden': 'true' }),
      onSelect: () => dispatch('hide_genre', genre),
    })),
  ];

  return {
    id: 'taste-feedback',
    label: 'Taste feedback',
    ariaLabel: `Taste feedback for ${cleanName}`,
    icon: SlidersHorizontal,
    availability: { state: 'enabled' },
    surfaces,
    group: 'tool',
    priority: 40,
    menuItems,
  };
}

function buildSaveArtistAction(
  artistName: string,
  deezerId: string,
  imageUrl: string | null | undefined,
  ctx: TitleActionContext,
  options: {
    readonly isFavoriteArtist?: boolean;
    readonly favoriteArtistBusy?: boolean;
    readonly onToggleFavoriteArtist?: () => Promise<void>;
  },
): TitleActionItem | null {
  if (!ctx.featureAvailable(FEATURE_IDS.music)) {
    return null;
  }
  const cleanName = artistName.trim();
  if (!cleanName) return null;

  const saved = options.isFavoriteArtist ?? favoriteArtistsStore.isFavorite(cleanName);
  const busy = options.favoriteArtistBusy ?? favoriteArtistsStore.isBusy(cleanName);
  const canToggle = Boolean(options.onToggleFavoriteArtist || ctx.csrfToken);

  const availability: ActionAvailability = canToggle
    ? { state: 'enabled' }
    : { state: 'disabled', reason: 'Sign in required to save favourite artists' };

  const surfaces: readonly TitleActionSurface[] = ['window'];

  return {
    id: 'save',
    label: saved ? 'Favourited' : 'Favourite',
    ariaLabel: saved ? `Remove ${cleanName} from favourites` : `Favourite ${cleanName}`,
    icon: saved ? BookmarkCheck : Bookmark,
    active: saved,
    busy,
    availability,
    surfaces,
    group: 'tool',
    priority: 10,
    onRun: async () => {
      if (options.onToggleFavoriteArtist) {
        await options.onToggleFavoriteArtist();
        return;
      }
      if (!ctx.csrfToken) return;
      const added = await favoriteArtistsStore.toggle(
        ctx.userId,
        { name: cleanName, deezerId, imageUrl: imageUrl ?? null },
        ctx.csrfToken,
      );
      ctx.toast.success(
        added
          ? `Added ${cleanName} to favourite artists.`
          : `Removed ${cleanName} from favourite artists.`,
      );
    },
  };
}

function buildReportAction(
  surfaces: readonly TitleActionSurface[],
  onRun: () => void,
): TitleActionItem {
  return {
    id: 'report-issue',
    label: 'Report issue',
    ariaLabel: 'Report issue',
    icon: AlertTriangle,
    variant: 'default',
    availability: { state: 'enabled' },
    surfaces,
    group: 'tool',
    priority: 50,
    onRun,
  };
}

function resolveDetailActions(
  payload: MusicDetailActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  if (!ctx.featureAvailable(FEATURE_IDS.music)) {
    return [];
  }
  const { detail } = payload;
  const items: TitleActionItem[] = [];

  if (detail.kind === 'album') {
    const effectiveStatus = payload.requestedLocally ? 'requested' : detail.status;
    const statusInfo = resolveMusicStatus(effectiveStatus, false);
    const canRequest = Boolean(payload.onRequestAlbum || ctx.csrfToken);

    if (statusInfo.requestable) {
      items.push({
        id: 'request',
        label: payload.requesting ? 'Requesting…' : 'Request album',
        ariaLabel: `Request album ${detail.title}`,
        icon: Plus,
        variant: 'accent',
        busy: Boolean(payload.requesting),
        availability: canRequest
          ? { state: 'enabled' }
          : { state: 'disabled', reason: 'Sign in required to submit requests' },
        surfaces: ['window'],
        group: 'request',
        priority: 10,
        quota: { integration: 'trackseerr', kind: 'albums' },
        onRun: async () => {
          if (payload.onRequestAlbum) {
            const ok = await payload.onRequestAlbum();
            if (ok !== false) {
              void ctx.quotas.refresh();
            }
            return;
          }
          if (!ctx.csrfToken) return;
          await postMusicRequest(
            {
              itemType: 'album',
              title: detail.title,
              artist: detail.artist ?? 'Unknown artist',
              album: detail.title,
              coverUrl: detail.coverUrl ?? null,
              releaseDate: detail.releaseDate ?? null,
              foreignId: detail.id,
            },
            ctx.csrfToken,
          );
          ctx.toast.success(`Requested "${detail.title}".`);
          void ctx.quotas.refresh();
        },
      });
    } else if (payload.requestedLocally || statusInfo.label === 'Requested') {
      items.push({
        id: 'request',
        label: 'Requested',
        ariaLabel: 'Requested',
        icon: Check,
        variant: 'accent',
        active: true,
        availability: { state: 'disabled', reason: 'Already requested' },
        surfaces: ['window'],
        group: 'request',
        priority: 10,
      });
    }

    if (detail.artistDiscoveryId) {
      const artistId = detail.artistDiscoveryId;
      items.push({
        id: 'open-artist',
        label: 'View artist',
        ariaLabel: detail.artist ? `Open artist ${detail.artist}` : 'Open artist',
        icon: User,
        availability: { state: 'enabled' },
        surfaces: ['window'],
        priority: 30,
        onRun: () => {
          if (payload.onOpenArtist) {
            payload.onOpenArtist(artistId);
          } else {
            ctx.openDetail(musicRef('artist', artistId));
          }
        },
      });
    }
  }

  if (detail.kind === 'artist') {
    const saveItem = buildSaveArtistAction(detail.title, detail.id, detail.coverUrl, ctx, payload);
    if (saveItem) {
      items.push(saveItem);
    }
  }

  const canViewRequest =
    payload.onViewRequest !== undefined &&
    (ctx.isAdmin ||
      (payload.existingRequest === undefined
        ? ctx.username !== null
        : isRecordOwnedByViewer(payload.existingRequest, ctx.username)));
  if (canViewRequest && payload.onViewRequest !== undefined) {
    const viewRequest = payload.onViewRequest;
    items.push({
      id: 'view-request',
      label: 'View request',
      ariaLabel: 'View request',
      icon: ExternalLink,
      variant: 'accent',
      availability: { state: 'enabled' },
      surfaces: ['window'],
      group: 'request',
      priority: 35,
      onRun: viewRequest,
    });
  }

  const artistName = detail.kind === 'artist' ? detail.title : (detail.artist ?? '');
  const feedbackItem = buildTasteFeedbackAction(
    artistName,
    detail.genres,
    ['window'],
    ctx,
    payload.onFeedback,
  );
  if (feedbackItem) {
    items.push(feedbackItem);
  }

  return withCancelActions(items, payload.cancelControls, ctx);
}

function resolveDetailTrackActions(
  payload: MusicDetailTrackActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  if (!ctx.featureAvailable(FEATURE_IDS.music)) {
    return [];
  }
  const { track, album } = payload;
  const items: TitleActionItem[] = [];
  const effectiveStatus = payload.requested ? 'requested' : track.status;
  const statusInfo = resolveMusicStatus(effectiveStatus, false);

  if (statusInfo.requestable && (payload.onRequest !== undefined || ctx.csrfToken !== null)) {
    items.push({
      id: 'request',
      label: 'Request',
      ariaLabel: `Request track ${track.title}`,
      icon: Plus,
      variant: 'accent',
      busy: Boolean(payload.requesting),
      availability: { state: 'enabled' },
      surfaces: ['row-tools'],
      priority: 20,
      quota: { integration: 'trackseerr', kind: 'tracks' },
      onRun: async () => {
        if (payload.onRequest) {
          const ok = await payload.onRequest();
          if (ok !== false) {
            void ctx.quotas.refresh();
          }
          return;
        }
        if (!ctx.csrfToken) return;
        await postMusicRequest(
          {
            itemType: 'track',
            title: track.title,
            artist: album.artist ?? 'Unknown artist',
            album: album.title,
            coverUrl: album.coverUrl ?? null,
            releaseDate: album.releaseDate ?? null,
            foreignId: track.id,
          },
          ctx.csrfToken,
        );
        ctx.toast.success(`Requested "${track.title}".`);
        void ctx.quotas.refresh();
      },
    });
  } else if (payload.requested || statusInfo.label === 'Requested') {
    items.push({
      id: 'request',
      label: 'Requested',
      ariaLabel: `Track ${track.title} requested`,
      icon: Check,
      variant: 'accent',
      active: true,
      availability: { state: 'disabled', reason: 'Already requested' },
      surfaces: ['row-tools'],
      priority: 20,
    });
  }

  if (ctx.csrfToken && ctx.featureAvailable(FEATURE_IDS.issues) && track.id.trim().length > 0) {
    const descriptor = buildMusicDetailReport({
      kind: 'track',
      id: track.id,
      title: track.title,
      artist: album.artist,
      posterUrl: album.coverUrl,
      parent: album.id.trim().length > 0 ? { kind: 'album', id: album.id } : null,
    });
    if (descriptor) {
      items.push(buildReportAction(['row-tools'], () => ctx.openReportIssue(descriptor)));
    }
  }

  if (payload.cancelControl !== undefined) {
    items.push({ ...cancelRequestAction(payload.cancelControl, ['row-tools']), priority: 30 });
  }

  return items;
}

function resolvePlaylistTrackActions(
  payload: MusicPlaylistTrackActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  if (!ctx.featureAvailable(FEATURE_IDS.music)) {
    return [];
  }
  const { track } = payload;
  const items: TitleActionItem[] = [];

  if (track.requestable) {
    const availability: ActionAvailability = payload.disabled
      ? { state: 'disabled', reason: 'Batch request in progress' }
      : payload.onRequest !== undefined || ctx.csrfToken !== null
        ? { state: 'enabled' }
        : { state: 'disabled', reason: 'Sign in required to submit requests' };

    items.push({
      id: 'request',
      label: 'Request track',
      ariaLabel: `Request ${track.title}`,
      icon: Plus,
      variant: 'accent',
      busy: Boolean(payload.requesting),
      availability,
      surfaces: ['row-tools'],
      priority: 20,
      quota: { integration: 'trackseerr', kind: 'tracks' },
      onRun: async () => {
        if (payload.onRequest) {
          await payload.onRequest();
          void ctx.quotas.refresh();
          return;
        }
        if (!ctx.csrfToken) return;
        await postMusicRequest(
          {
            itemType: 'track',
            title: track.title,
            artist: track.artist || 'Unknown artist',
            album: track.album,
            coverUrl: null,
            releaseDate: null,
            foreignId: null,
          },
          ctx.csrfToken,
        );
        ctx.toast.success(`Requested "${track.title}".`);
        void ctx.quotas.refresh();
      },
    });
  }

  return items;
}

function resolveLibraryAlbumActions(
  payload: MusicLibraryAlbumActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  if (!ctx.featureAvailable(FEATURE_IDS.musicLibrary)) {
    return [];
  }
  const { album } = payload;
  const items: TitleActionItem[] = [];
  const artistSeed = musicLibraryArtistFromAlbum(album);

  if (artistSeed) {
    items.push({
      id: 'open-artist',
      label: 'View artist',
      ariaLabel: `Open artist ${artistSeed.name}`,
      icon: User,
      availability: { state: 'enabled' },
      surfaces: ['window'],
      priority: 20,
      onRun: () => {
        if (payload.onOpenArtist) {
          payload.onOpenArtist(artistSeed);
        } else {
          ctx.openDetail(musicLibraryArtistRef(artistSeed));
        }
      },
    });
  }

  if (ctx.csrfToken && ctx.featureAvailable(FEATURE_IDS.issues)) {
    items.push(
      buildReportAction(['window', 'row-tools'], () =>
        ctx.openReportIssue(buildMusicLibraryAlbumReport(album)),
      ),
    );
  }

  return items;
}

function resolveLibraryArtistActions(
  payload: MusicLibraryArtistActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  if (!ctx.featureAvailable(FEATURE_IDS.musicLibrary)) {
    return [];
  }
  const { artist } = payload;
  const items: TitleActionItem[] = [];

  const saveItem = buildSaveArtistAction(artist.name, '', artist.coverUrl, ctx, payload);
  if (saveItem) {
    items.push(saveItem);
  }

  if (ctx.csrfToken && ctx.featureAvailable(FEATURE_IDS.issues)) {
    items.push(
      buildReportAction(['window', 'row-tools'], () =>
        ctx.openReportIssue(buildMusicLibraryArtistReport(artist)),
      ),
    );
  }

  return items;
}

function resolveLibraryTrackActions(
  target: TitleActionTarget,
  payload: MusicLibraryTrackActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  if (!ctx.featureAvailable(FEATURE_IDS.musicLibrary)) {
    return [];
  }
  const { track, album } = payload;
  const items: TitleActionItem[] = [];

  if (ctx.csrfToken && ctx.featureAvailable(FEATURE_IDS.issues)) {
    items.push(
      buildReportAction(['row-tools'], () =>
        ctx.openReportIssue(buildMusicLibraryTrackReport(track, album, target.id)),
      ),
    );
  }

  return items;
}

/**
 * Title action adapter for music discovery/requests (TrackSeerr) and music libraries (Navidrome
 * or any registered music library source). Matches on target kind and registered feature capabilities
 * rather than provider names.
 */
export const musicAdapter: TitleActionAdapter = {
  id: 'music',
  requiresAnyFeature: [FEATURE_IDS.music, FEATURE_IDS.musicLibrary],

  matches(target: TitleActionTarget): boolean {
    if (target.kind === 'music-library-album') return unwrapLibraryAlbum(target.payload) !== null;
    if (target.kind === 'music-library-artist') return unwrapLibraryArtist(target.payload) !== null;
    if (target.kind === 'music-library-track') return unwrapLibraryTrack(target.payload) !== null;
    if (target.kind === 'album' || target.kind === 'artist' || target.kind === 'track') {
      return (
        isMusicDetailWrapper(target.payload) ||
        isMusicDetailInput(target.payload) ||
        isMusicDetailTrackPayload(target.payload) ||
        isMusicPlaylistTrackPayload(target.payload)
      );
    }
    return false;
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    if (target.kind === 'music-library-album') {
      const payload = unwrapLibraryAlbum(target.payload);
      return payload ? resolveLibraryAlbumActions(payload, ctx) : [];
    }
    if (target.kind === 'music-library-artist') {
      const payload = unwrapLibraryArtist(target.payload);
      return payload ? resolveLibraryArtistActions(payload, ctx) : [];
    }
    if (target.kind === 'music-library-track') {
      const payload = unwrapLibraryTrack(target.payload);
      return payload ? resolveLibraryTrackActions(target, payload, ctx) : [];
    }
    if (isMusicDetailTrackPayload(target.payload)) {
      return resolveDetailTrackActions(target.payload, ctx);
    }
    if (isMusicPlaylistTrackPayload(target.payload)) {
      return resolvePlaylistTrackActions(target.payload, ctx);
    }
    if (isMusicDetailWrapper(target.payload)) {
      return resolveDetailActions(target.payload, ctx);
    }
    if (isMusicDetailInput(target.payload)) {
      return resolveDetailActions({ detail: target.payload }, ctx);
    }
    return [];
  },
};

export const adapter: TitleActionAdapter = musicAdapter;
