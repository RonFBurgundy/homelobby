import type { ReactNode } from 'react';
import type { DetailRef } from '../detail';
import type { FeatureRequirement } from '../features/availability';
import type { LibraryFormatsLookup } from '../hooks/useLibraryFormats';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookItem,
  BookRequestKind,
  BookSearchResult,
  ComicSeries,
  MusicDiscoveryItem,
  MusicLibraryAlbum,
  MusicLibraryArtist,
  PodcastSummary,
} from '@homelobby/shared';

/** Callbacks and view state every group renderer may use. Owned by the core, filled by the view. */
export interface SearchRenderContext {
  /** Active domain chip ('all' or a provider domain). */
  readonly domainFilter: string;
  readonly focusedKey: string | null;
  readonly registerRowRef: (key: string, el: HTMLElement | null) => void;
  readonly canRequest: boolean;
  readonly onOpenSeerrDetail: (mediaType: 'movie' | 'tv', id: number) => void;
  readonly onOpenMusicDetail: (kind: 'album' | 'artist', id: string) => void;
  readonly onOpenMusicLibraryAlbum?: (album: MusicLibraryAlbum) => void;
  readonly onOpenMusicLibraryArtist?: (artist: MusicLibraryArtist) => void;
  readonly onRequestMusicItem: (item: MusicDiscoveryItem) => Promise<void>;
  readonly musicRequestingId: string | null;
  readonly onOpenLibraryBook: (book: BookItem) => void;
  readonly onOpenAudiobook: (item: AudiobookItem) => void;
  readonly onOpenComic?: (series: ComicSeries) => void;
  readonly onOpenPodcast?: (podcast: PodcastSummary) => void;
  readonly onOpenDiscoverBook?: (book: BookDiscoverItem, kind: BookRequestKind) => void;
  readonly onOpenPerson?: (ref: DetailRef) => void;
  readonly onRequestBook: (book: BookSearchResult, kind: BookRequestKind) => Promise<void>;
  readonly requestingBookId: string | null;
  readonly requestedBookIds: ReadonlySet<string>;
  readonly libraryFormats?: LibraryFormatsLookup;
}

export interface SearchGroup {
  /** Slug, unique across all groups. The row focus key is `search-${id}`. */
  readonly id: string;
  readonly title: string;
  readonly providerId: string;
  /**
   * Domains this group is listed under. Defaults to the owning provider's domain.
   * A group may belong to several (audiobooks also count under books).
   */
  readonly domains?: readonly string[];
  readonly items: readonly unknown[];
  readonly render: (ctx: SearchRenderContext) => ReactNode;
}

export interface SearchProvider extends FeatureRequirement {
  /** Slug: lowercase letters, digits and single dashes. */
  readonly id: string;
  readonly label: string;
  /** Filter chip this provider's results belong to, e.g. 'media', 'music', 'books'. */
  readonly domain: string;
  /** library = items the server already has; catalogue = things to request. */
  readonly kind?: 'library' | 'catalogue';
  /** Ascending render order. */
  readonly order: number;
  readonly isEnabled?: () => boolean;
  readonly search: (query: string, signal: AbortSignal) => Promise<readonly SearchGroup[]>;
}

export interface SearchRegistry {
  /** Throws on a bad or duplicate id. Returns an unregister function. */
  readonly register: (provider: SearchProvider) => () => void;
  /** Enabled providers whose feature requirement is met, in `order` (ties keep registration order). */
  readonly list: (available: ReadonlySet<string>) => readonly SearchProvider[];
}
