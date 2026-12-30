import type { CancelControl } from './cancelAction';
import type { RefObject } from 'react';
import type {
  AudiobookItem,
  BookBookmark,
  BookDiscoverItem,
  BookItem,
  BookRequestKind,
  BookSearchResult,
  ComicBook,
  ComicSeries,
  CreateMediaRequest,
  CreateMediaRequestResponse,
  LibraryGenreItem,
  MusicDetailTrack,
  MusicDiscoveryItem,
  MusicLibraryAlbum,
  MusicLibraryArtist,
  MusicLibraryTrack,
  MusicPlaylistTrack,
  PodcastEpisode,
  PodcastSummary,
  RecentRequestItem,
  RequestStatus,
  SavedItem,
  SeerrMediaDetail,
  SeerrMediaItem,
  SeerrRequestRecord,
} from '@homelobby/shared';
import {
  audiobookRef,
  bookRef,
  comicRef,
  discoverBookRef,
  musicLibraryAlbumRef,
  musicLibraryArtistRef,
  musicRef,
  podcastRef,
  refFromRecentRequest,
  seerrRef,
  type DetailRef,
} from '../detail';
import type { ReportIssueDescriptor } from '../components/views/issues/issuesRegistry';
import type { TitleActionTarget } from './types';

export type MusicFeedbackKind = 'more_artist' | 'hide_artist' | 'hide_genre';

export interface MusicActionTargetInput {
  readonly kind: string;
  readonly id: string;
  readonly title: string;
  readonly artist?: string | null | undefined;
  readonly artistDiscoveryId?: string | null | undefined;
  readonly coverUrl?: string | null | undefined;
  readonly releaseDate?: string | null | undefined;
  readonly status?: string | null | undefined;
  readonly genres?: readonly string[] | undefined;
}

export interface MusicDetailActionOptions {
  readonly requesting?: boolean;
  readonly requestedLocally?: boolean;
  readonly existingRequest?: RecentRequestItem;
  readonly cancelControls?: readonly CancelControl[];
  readonly onRequestAlbum?: () => Promise<void | boolean>;
  readonly onOpenArtist?: (artistId: string) => void;
  readonly onViewRequest?: () => void;
  readonly onFeedback?: (kind: MusicFeedbackKind, genre?: string) => void;
  readonly isFavoriteArtist?: boolean;
  readonly favoriteArtistBusy?: boolean;
  readonly onToggleFavoriteArtist?: () => Promise<void>;
}

export interface MusicDetailActionPayload extends MusicDetailActionOptions {
  readonly detail: MusicActionTargetInput;
}

export interface MusicDiscoveryActionOptions {
  readonly inLibrary?: boolean;
  readonly canRequest?: boolean;
  readonly requesting?: boolean;
  readonly onRequest?: (item: MusicDiscoveryItem) => Promise<void>;
  readonly onOpenArtist?: (artistId: string) => void;
  readonly onFeedback?: (kind: MusicFeedbackKind, genre?: string) => void;
  readonly isFavoriteArtist?: boolean;
  readonly favoriteArtistBusy?: boolean;
  readonly onToggleFavoriteArtist?: () => Promise<void>;
}

export interface MusicDiscoveryActionPayload extends MusicDiscoveryActionOptions {
  readonly item: MusicDiscoveryItem;
}

export interface MusicDetailTrackActionOptions {
  readonly cancelControl?: CancelControl;
  readonly requesting?: boolean;
  readonly requested?: boolean;
  readonly onRequest?: () => Promise<void | boolean>;
}

export interface MusicDetailTrackActionPayload extends MusicDetailTrackActionOptions {
  readonly track: MusicDetailTrack;
  readonly album: MusicActionTargetInput;
}

export interface MusicPlaylistTrackActionOptions {
  readonly requesting?: boolean;
  readonly disabled?: boolean;
  readonly onRequest?: () => void | Promise<void>;
}

export interface MusicPlaylistTrackActionPayload extends MusicPlaylistTrackActionOptions {
  readonly key: string;
  readonly track: MusicPlaylistTrack;
}

export interface MusicLibraryAlbumActionOptions {
  readonly onOpenArtist?: (artist: MusicLibraryArtist) => void;
}

export interface MusicLibraryAlbumActionPayload extends MusicLibraryAlbumActionOptions {
  readonly kind: 'music-library-album';
  readonly album: MusicLibraryAlbum;
}

export interface MusicLibraryArtistActionOptions {
  readonly isFavoriteArtist?: boolean;
  readonly favoriteArtistBusy?: boolean;
  readonly onToggleFavoriteArtist?: () => Promise<void>;
}

export interface MusicLibraryArtistActionPayload extends MusicLibraryArtistActionOptions {
  readonly kind: 'music-library-artist';
  readonly artist: MusicLibraryArtist;
}

export interface MusicLibraryTrackActionPayload {
  readonly kind: 'music-library-track';
  readonly track: MusicLibraryTrack;
  readonly album?: MusicLibraryAlbum;
}

export interface MediaDetailActionOptions {
  readonly integration?: string;
  readonly seasonPickerOpen?: boolean;
  readonly requestOptionsOpen?: boolean;
  readonly submitting?: boolean;
  readonly cancelling?: boolean;
  readonly editingSeasons?: boolean;
  readonly existingRequest?: RecentRequestItem;
  /** True when `existingRequest` was submitted from this very window. */
  readonly justRequested?: boolean;
  readonly onSubmitRequest?: (
    input: CreateMediaRequest,
  ) => Promise<CreateMediaRequestResponse | null>;
  readonly onRequested?: (is4k: boolean) => void;
  readonly onChooseSeasons?: () => void;
  readonly onChooseOptions?: () => void;
  readonly onViewRequest?: () => void;
  readonly onCancelRequest?: () => void | Promise<void>;
  readonly onEditSeasons?: () => void;
  readonly requestPanelId?: string;
  readonly requestButtonRef?: RefObject<HTMLButtonElement>;
}

export interface MediaDetailActionPayload extends MediaDetailActionOptions {
  readonly detail: SeerrMediaDetail;
}

export interface MediaItemActionOptions {
  readonly integration?: string;
  readonly onQuickRequest?: (item: SeerrMediaItem) => void;
  readonly quickRequestDisabled?: boolean;
}

/** A poster card's movie/TV result (Discover rails, search, browse grids). */
export interface MediaItemActionPayload extends MediaItemActionOptions {
  readonly mediaItem: SeerrMediaItem;
}

export interface MediaRequestRowActionPayload {
  readonly record: SeerrRequestRecord;
  readonly canCancel?: boolean;
  readonly cancelling?: boolean;
  readonly editing?: boolean;
  readonly onCancel?: () => void | Promise<void>;
  readonly onToggleEdit?: () => void;
  readonly onOpenDetail?: (ref: DetailRef) => void;
}

export interface RequestItemActionOptions {
  readonly cancelling?: boolean;
  readonly editingSeasons?: boolean;
  readonly focusLabel?: string | null;
  readonly onOpenFocus?: () => void;
  readonly onViewRequest?: () => void;
  readonly onCancelRequest?: () => void | Promise<void>;
  readonly onEditSeasons?: () => void;
  readonly onCancelled?: () => void;
  /** Runs when a grouped cancel only partly succeeded. */
  readonly onPartialCancel?: () => void;
}

export interface RequestItemActionPayload extends RequestItemActionOptions {
  readonly item: RecentRequestItem;
}

export function seerrMediaActionTarget(
  detail: SeerrMediaDetail,
  options?: MediaDetailActionOptions,
): TitleActionTarget {
  const payload: SeerrMediaDetail | MediaDetailActionPayload =
    options !== undefined ? { detail, ...options } : detail;
  return {
    integration: options?.integration ?? 'seerr',
    kind: detail.mediaType,
    id: String(detail.id),
    title: detail.title,
    status: detail.status,
    detailRef: seerrRef(detail.mediaType, detail.id),
    payload,
  };
}

export function seerrMediaItemActionTarget(
  item: SeerrMediaItem,
  options?: MediaItemActionOptions,
): TitleActionTarget {
  const payload: MediaItemActionPayload = { mediaItem: item, ...options };
  return {
    integration: options?.integration ?? 'seerr',
    kind: item.mediaType,
    id: String(item.id),
    title: item.title,
    status: item.status,
    detailRef: seerrRef(item.mediaType, item.id),
    payload,
  };
}

export function mediaRequestRowActionTarget(
  input: MediaRequestRowActionPayload,
  integration: string = 'seerr',
): TitleActionTarget {
  const { record } = input;
  return {
    integration,
    kind: 'media-request',
    id: String(record.id),
    title: record.title,
    subtitle: record.releaseDate ? record.releaseDate.slice(0, 4) : null,
    status: record.status,
    detailRef: record.mediaId > 0 ? seerrRef(record.mediaType, record.mediaId) : null,
    payload: input,
  };
}

export interface BookActionOptions {
  readonly cancelControls?: readonly CancelControl[];
  readonly integration?: string;
  readonly hasAudiobook?: boolean;
  readonly audiobookLookupPending?: boolean;
  readonly requestingAudiobook?: boolean;
  readonly audiobookRequested?: boolean;
  readonly onRequestAudiobook?: () => void | boolean | Promise<void | boolean>;
  readonly onAudiobookRequested?: () => void;
  readonly onDownloadClick?: () => void;
  readonly sendingToEreader?: boolean;
  readonly onSentToEreader?: (message: string) => void;
  readonly seriesName?: string | null;
  readonly onOpenSeries?: () => void;
  readonly onOpenAuthor?: (author: string) => void;
  readonly onBeforeNavigate?: () => void;
}

export interface BookActionPayload extends BookActionOptions {
  readonly book: BookItem;
}

export interface AudiobookActionOptions {
  readonly cancelControls?: readonly CancelControl[];
  readonly integration?: string;
  readonly hasEbook?: boolean;
  readonly ebookLookupPending?: boolean;
  readonly requestingEbook?: boolean;
  readonly ebookRequested?: boolean;
  readonly onRequestEbook?: () => void | boolean | Promise<void | boolean>;
  readonly onEbookRequested?: () => void;
  readonly onDownloadClick?: () => void;
  readonly onOpenSeries?: () => void;
  readonly onOpenAuthor?: (author: string) => void;
  readonly onBeforeNavigate?: () => void;
}

export interface AudiobookActionPayload extends AudiobookActionOptions {
  readonly item: AudiobookItem;
}

export interface BookExistingRequestActionInfo {
  readonly kind: BookRequestKind;
  readonly status: RequestStatus;
  readonly requestedBy?: string | null;
  readonly requestedByViewer?: boolean;
  readonly onViewRequest?: () => void;
  readonly onOpenLibrary?: () => void;
}

export interface BookDiscoverActionOptions {
  readonly cancelControls?: readonly CancelControl[];
  readonly canRequest?: boolean;
  readonly hasEbook?: boolean;
  readonly hasAudiobook?: boolean;
  readonly ebookLookupPending?: boolean;
  readonly audiobookLookupPending?: boolean;
  readonly submittingKind?: BookRequestKind | null;
  readonly ebookRequested?: boolean;
  readonly audiobookRequested?: boolean;
  readonly note?: string;
  readonly onRequest?: (kind: BookRequestKind) => void | boolean | Promise<void | boolean>;
  readonly onRequested?: (kind: BookRequestKind, book: BookDiscoverItem) => void;
  readonly existingRequest?: BookExistingRequestActionInfo;
  readonly onOpenSeries?: () => void;
  readonly onOpenAuthor?: (author: string) => void;
  readonly onBeforeNavigate?: () => void;
}

export interface BookDiscoverActionPayload extends BookDiscoverActionOptions {
  readonly book: BookDiscoverItem;
}

export interface BookSearchActionOptions {
  readonly preferredKind: BookRequestKind;
  readonly canRequest?: boolean;
  readonly hasEbook?: boolean;
  readonly hasAudiobook?: boolean;
  readonly requesting?: boolean;
  readonly requested?: boolean;
  readonly onRequest?: (book: BookSearchResult, kind: BookRequestKind) => void | Promise<void>;
}

export interface BookSearchActionPayload extends BookSearchActionOptions {
  readonly book: BookSearchResult;
}

export interface SavedBookActionOptions {
  readonly onDownloadClick?: () => void;
  readonly onBeforeNavigate?: () => void;
}

export interface SavedBookActionPayload extends SavedBookActionOptions {
  readonly savedItem?: SavedItem;
  readonly bookmark?: BookBookmark;
}

export function bookActionTarget(book: BookItem, options?: BookActionOptions): TitleActionTarget {
  const payload: BookItem | BookActionPayload =
    options !== undefined ? { book, ...options } : book;
  return {
    integration: options?.integration ?? 'calibre-web',
    kind: 'book',
    id: String(book.id),
    title: book.title,
    subtitle: book.authors[0] ?? null,
    detailRef: bookRef(book),
    payload,
  };
}

export function audiobookActionTarget(
  item: AudiobookItem,
  options?: AudiobookActionOptions,
): TitleActionTarget {
  const payload: AudiobookItem | AudiobookActionPayload =
    options !== undefined ? { item, ...options } : item;
  return {
    integration: options?.integration ?? 'audiobookshelf',
    kind: 'audiobook',
    id: item.id,
    title: item.title,
    subtitle: item.authors[0] ?? null,
    detailRef: audiobookRef(item),
    payload,
  };
}

export function bookDiscoverActionTarget(
  book: BookDiscoverItem,
  options?: BookDiscoverActionOptions,
): TitleActionTarget {
  const payload: BookDiscoverItem | BookDiscoverActionPayload =
    options !== undefined ? { book, ...options } : book;
  return {
    integration: 'books',
    kind: 'book-discovery',
    id: book.id,
    title: book.title,
    subtitle: book.authors[0] ?? null,
    detailRef: discoverBookRef(book),
    payload,
  };
}

export function bookSearchActionTarget(
  book: BookSearchResult,
  options: BookSearchActionOptions,
): TitleActionTarget {
  const payload: BookSearchActionPayload = { book, ...options };
  return {
    integration: 'books',
    kind: 'book-search',
    id: book.externalId,
    title: book.title,
    subtitle: book.authors[0] ?? null,
    payload,
  };
}

export function savedBookActionTarget(
  entry: SavedItem | BookBookmark,
  kind: 'book' | 'audiobook',
  options?: SavedBookActionOptions,
): TitleActionTarget {
  const isBookmark = 'bookId' in entry;
  const id = isBookmark ? String(entry.bookId) : entry.itemId;
  const payload: SavedBookActionPayload = isBookmark
    ? { bookmark: entry, ...options }
    : { savedItem: entry, ...options };
  return {
    integration: kind === 'audiobook' ? 'audiobookshelf' : 'calibre-web',
    kind,
    id,
    title: entry.title,
    subtitle: entry.authors[0] ?? null,
    payload,
  };
}

export function musicDetailActionTarget(
  detail: MusicActionTargetInput,
  options?: MusicDetailActionOptions,
): TitleActionTarget {
  const payload: MusicActionTargetInput | MusicDetailActionPayload =
    options !== undefined ? { detail, ...options } : detail;
  const detailRef =
    detail.kind === 'album' || detail.kind === 'artist'
      ? musicRef(detail.kind, detail.id)
      : null;
  return {
    integration: 'trackseerr',
    kind: detail.kind,
    id: detail.id,
    title: detail.title,
    subtitle: detail.artist ?? null,
    status: detail.status ?? null,
    detailRef,
    payload,
  };
}

export function musicDiscoveryActionTarget(
  item: MusicDiscoveryItem,
  options?: MusicDiscoveryActionOptions,
): TitleActionTarget {
  const payload: MusicDiscoveryActionPayload = { item, ...options };
  const detailRef =
    item.itemType === 'artist'
      ? musicRef('artist', item.artistDiscoveryId ?? item.id)
      : item.albumDiscoveryId
        ? musicRef('album', item.albumDiscoveryId)
        : item.artistDiscoveryId && item.itemType === 'track'
          ? musicRef('artist', item.artistDiscoveryId)
          : musicRef('album', item.id);
  return {
    integration: 'trackseerr',
    kind: item.itemType,
    id: item.id,
    title: item.title,
    subtitle: item.artist || null,
    status: item.status ?? item.requestStatus ?? null,
    detailRef,
    payload,
  };
}

export function musicDetailTrackActionTarget(
  track: MusicDetailTrack,
  album: MusicActionTargetInput,
  options?: MusicDetailTrackActionOptions,
): TitleActionTarget {
  const payload: MusicDetailTrackActionPayload = { track, album, ...options };
  return {
    integration: 'trackseerr',
    kind: 'track',
    id: track.id,
    title: track.title,
    subtitle: album.artist ?? null,
    status: options?.requested ? 'requested' : track.status,
    payload,
  };
}

export function playlistTrackActionTarget(
  entry: { readonly key: string; readonly track: MusicPlaylistTrack },
  options?: MusicPlaylistTrackActionOptions,
): TitleActionTarget {
  const payload: MusicPlaylistTrackActionPayload = {
    key: entry.key,
    track: entry.track,
    ...options,
  };
  return {
    integration: 'trackseerr',
    kind: 'track',
    id: entry.key,
    title: entry.track.title,
    subtitle: entry.track.artist || null,
    status: entry.track.requestState ?? entry.track.availability,
    payload,
  };
}

export function musicLibraryAlbumActionTarget(
  album: MusicLibraryAlbum,
  options?: MusicLibraryAlbumActionOptions,
): TitleActionTarget {
  const payload: MusicLibraryAlbumActionPayload = {
    kind: 'music-library-album',
    album,
    ...options,
  };
  return {
    integration: album.sourceId,
    kind: 'music-library-album',
    id: `${album.sourceId}:${album.id}`,
    title: album.title,
    subtitle: album.artist,
    status: 'available',
    detailRef: musicLibraryAlbumRef(album),
    payload,
  };
}

export function musicLibraryArtistActionTarget(
  artist: MusicLibraryArtist,
  options?: MusicLibraryArtistActionOptions,
): TitleActionTarget {
  const payload: MusicLibraryArtistActionPayload = {
    kind: 'music-library-artist',
    artist,
    ...options,
  };
  return {
    integration: artist.sourceId,
    kind: 'music-library-artist',
    id: `${artist.sourceId}:${artist.id}`,
    title: artist.name,
    subtitle: null,
    status: 'available',
    detailRef: musicLibraryArtistRef(artist),
    payload,
  };
}

export function musicLibraryTrackActionTarget(
  track: MusicLibraryTrack,
  album?: MusicLibraryAlbum,
): TitleActionTarget {
  const payload: MusicLibraryTrackActionPayload = {
    kind: 'music-library-track',
    track,
    ...(album !== undefined ? { album } : {}),
  };
  return {
    integration: album?.sourceId ?? 'music-library',
    kind: 'music-library-track',
    id: album ? `${album.sourceId}:${track.id}` : track.id,
    title: track.title,
    subtitle: track.artist ?? album?.artist ?? null,
    status: 'available',
    payload,
  };
}

export function requestItemActionTarget(
  item: RecentRequestItem,
  options?: RequestItemActionOptions,
): TitleActionTarget {
  const payload: RecentRequestItem | RequestItemActionPayload =
    options !== undefined ? { item, ...options } : item;
  return {
    integration: item.sourceId || item.domain,
    kind: 'request',
    id: item.id,
    title: item.title,
    subtitle: item.subtitle,
    status: item.status,
    detailRef: refFromRecentRequest(item),
    payload,
  };
}

function splitCompositeId(
  compositeId: string,
  fallbackSourceId: string,
): { readonly sourceId: string; readonly id: string } {
  const idx = compositeId.indexOf(':');
  if (idx > 0 && idx < compositeId.length - 1) {
    return { sourceId: compositeId.slice(0, idx), id: compositeId.slice(idx + 1) };
  }
  return { sourceId: fallbackSourceId, id: compositeId };
}

/** Reconstructs a minimal `ComicSeries` seed from a saved item so cards can open `ComicSeriesDetailModal`. */
export function comicSeriesFromSavedItem(item: SavedItem): ComicSeries {
  const { sourceId, id } = splitCompositeId(item.itemId, 'komga');
  return {
    sourceId,
    id,
    libraryId: null,
    title: item.title,
    summary: null,
    publisher: null,
    status: null,
    genres: [],
    authors: [...item.authors],
    bookCount: 0,
    coverUrl: item.coverUrl,
  };
}

/** Reconstructs a minimal `PodcastSummary` seed from a saved item so cards can open `PodcastDetailModal`. */
export function podcastSummaryFromSavedItem(item: SavedItem): PodcastSummary {
  const { sourceId, id } = splitCompositeId(item.itemId, 'audiobookshelf');
  return {
    sourceId,
    id,
    title: item.title,
    author: item.authors[0] ?? null,
    description: null,
    episodeCount: 0,
    coverUrl: item.coverUrl,
  };
}

/** Reconstructs a minimal `ComicSeries` seed from a genre index item so genre cards can open `ComicSeriesDetailModal`. */
export function comicSeriesFromGenreItem(item: LibraryGenreItem): ComicSeries {
  const { sourceId, id } = splitCompositeId(item.externalId, 'komga');
  return {
    sourceId,
    id,
    libraryId: null,
    title: item.title,
    summary: null,
    publisher: null,
    status: null,
    genres: [],
    authors: [...item.authors],
    bookCount: 0,
    coverUrl: item.coverUrl,
  };
}

/** Reconstructs a minimal `PodcastSummary` seed from a genre index item so genre cards can open `PodcastDetailModal`. */
export function podcastSummaryFromGenreItem(item: LibraryGenreItem): PodcastSummary {
  const { sourceId, id } = splitCompositeId(item.externalId, 'audiobookshelf');
  return {
    sourceId,
    id,
    title: item.title,
    author: item.authors[0] ?? null,
    description: null,
    episodeCount: 0,
    coverUrl: item.coverUrl,
  };
}

export interface ComicSeriesActionPayload {
  readonly kind: 'series';
  readonly series: ComicSeries;
}

export interface ComicBookActionPayload {
  readonly kind: 'book';
  readonly book: ComicBook;
  readonly series?: ComicSeries;
}

export interface PodcastShowActionPayload {
  readonly kind: 'show';
  readonly podcast: PodcastSummary;
}

export interface PodcastEpisodeActionPayload {
  readonly kind: 'episode';
  readonly episode: PodcastEpisode;
  readonly podcast?: PodcastSummary;
}

export function comicSeriesActionTarget(series: ComicSeries): TitleActionTarget {
  const payload: ComicSeriesActionPayload = { kind: 'series', series };
  return {
    integration: series.sourceId,
    kind: 'comic',
    id: `${series.sourceId}:${series.id}`,
    title: series.title,
    subtitle: series.authors[0] ?? series.publisher ?? null,
    detailRef: comicRef(series),
    payload,
  };
}

export function comicBookActionTarget(
  book: ComicBook,
  series?: ComicSeries,
): TitleActionTarget {
  const payload: ComicBookActionPayload = {
    kind: 'book',
    book,
    ...(series !== undefined ? { series } : {}),
  };
  return {
    integration: series?.sourceId ?? 'comics',
    kind: 'comic-book',
    id: series ? `${series.sourceId}:${book.id}` : book.id,
    title: book.title,
    subtitle: series?.authors[0] ?? series?.publisher ?? null,
    payload,
  };
}

export function podcastActionTarget(podcast: PodcastSummary): TitleActionTarget {
  const payload: PodcastShowActionPayload = { kind: 'show', podcast };
  return {
    integration: podcast.sourceId,
    kind: 'podcast',
    id: `${podcast.sourceId}:${podcast.id}`,
    title: podcast.title,
    subtitle: podcast.author ?? null,
    detailRef: podcastRef(podcast),
    payload,
  };
}

export function podcastEpisodeActionTarget(
  episode: PodcastEpisode,
  podcast?: PodcastSummary,
): TitleActionTarget {
  const payload: PodcastEpisodeActionPayload = {
    kind: 'episode',
    episode,
    ...(podcast !== undefined ? { podcast } : {}),
  };
  return {
    integration: podcast?.sourceId ?? 'podcasts',
    kind: 'podcast-episode',
    id: podcast ? `${podcast.sourceId}:${episode.id}` : episode.id,
    title: episode.title,
    subtitle: podcast?.author ?? null,
    payload,
  };
}

export interface CollectionGapVolumeActionPayload {
  readonly kind: 'collection-gap-volume';
  /** Quota/request kind of the missing volume (`ebook`, `audiobook`, ...). */
  readonly contentType: string;
  readonly busy: boolean;
  readonly canRequest: boolean;
  readonly onRequest: () => void | Promise<void>;
}

/** One missing volume in a "Missing from your series" row. */
export function collectionGapVolumeActionTarget(
  input: Omit<CollectionGapVolumeActionPayload, 'kind'> & {
    readonly id: string;
    readonly title: string;
    readonly seriesName?: string | null;
  },
): TitleActionTarget {
  const { id, title, seriesName, ...rest } = input;
  const payload: CollectionGapVolumeActionPayload = { kind: 'collection-gap-volume', ...rest };
  return {
    integration: 'books',
    kind: 'collection-gap-volume',
    id,
    title,
    subtitle: seriesName ?? null,
    linkRef: null,
    payload,
  };
}

export interface RequestRowActionPayload {
  readonly kind: 'request-row';
  readonly canReport: boolean;
  readonly issueTarget: ReportIssueDescriptor | null;
  readonly canCancel: boolean;
  readonly cancelRemovesRecordOnly?: boolean;
  readonly cancelling: boolean;
  readonly onCancel: () => void | Promise<void>;
  readonly editing: boolean;
  readonly onToggleEdit?: () => void;
  /** Opens the row's title window in the view that lists it, carrying the row's request. */
  readonly onOpenDetail?: (ref: DetailRef) => void;
}

/** A My Requests row for any request source that has no richer target of its own. */
export function requestRowActionTarget(
  input: Omit<RequestRowActionPayload, 'kind'> & {
    readonly integration: string;
    readonly id: string;
    readonly title: string;
    readonly subtitle?: string | null;
    readonly detailRef?: TitleActionTarget['detailRef'];
  },
): TitleActionTarget {
  const { integration, id, title, subtitle, detailRef, ...rest } = input;
  const payload: RequestRowActionPayload = { kind: 'request-row', ...rest };
  return {
    integration,
    kind: 'request-row',
    id,
    title,
    subtitle: subtitle ?? null,
    detailRef: detailRef ?? null,
    linkRef: null,
    payload,
  };
}
