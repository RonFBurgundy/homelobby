import { Fragment, useEffect, useMemo, useRef, type RefObject } from 'react';
import { Loader2, SearchX } from 'lucide-react';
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
import { MusicDiscoveryItemSchema } from '@homelobby/shared';
import { musicLibraryQuery } from '../../discover/providers/music';
import type { UseUnifiedSearchResult } from '../../hooks/useUnifiedSearch';
import { useFocusedRow } from '../../hooks/useFocusedRow';
import { useLibraryFormats, type LibraryFormatsLookup } from '../../hooks/useLibraryFormats';
import { useToast } from '../ui';
import type { DetailRef } from '../../detail';
import {
  countDomainItems,
  groupMatchesDomain,
  listSearchDomains,
  type SearchRenderContext,
} from '../../search';

const NO_LOCAL_TITLES: Readonly<Record<string, readonly string[]>> = {};

function isMusicItem(value: unknown): value is MusicDiscoveryItem {
  return MusicDiscoveryItemSchema.safeParse(value).success;
}

/** 'all' or the id of a domain contributed by a registered search provider. */
export type SearchDomainFilter = string;

export interface DiscoverSearchResultsProps {
  readonly query: string;
  readonly search: UseUnifiedSearchResult;
  readonly domainFilter: SearchDomainFilter;
  readonly onChangeDomainFilter: (filter: SearchDomainFilter) => void;
  readonly onClearSearch: () => void;
  readonly scrollContainerRef: RefObject<HTMLDivElement | null>;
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
  readonly bookRequestError: string | null;
  readonly canRequest: boolean;
  readonly libraryFormats?: LibraryFormatsLookup;
  /** Search domain whose rows lead while no category chip is narrowing. It hides nothing. */
  readonly preferredDomain?: string;
  /** Within the preferred domain, rows from `library` providers lead. */
  readonly preferLibrary?: boolean;
}

export function DiscoverSearchResults({
  query,
  search,
  domainFilter,
  onChangeDomainFilter,
  onClearSearch,
  scrollContainerRef,
  onOpenSeerrDetail,
  onOpenMusicDetail,
  onOpenMusicLibraryAlbum,
  onOpenMusicLibraryArtist,
  onRequestMusicItem,
  musicRequestingId,
  onOpenLibraryBook,
  onOpenAudiobook,
  onOpenComic,
  onOpenPodcast,
  onOpenDiscoverBook,
  onOpenPerson,
  onRequestBook,
  requestingBookId,
  requestedBookIds,
  bookRequestError,
  canRequest,
  libraryFormats: libraryFormatsProp,
  preferredDomain,
  preferLibrary = false,
}: DiscoverSearchResultsProps): JSX.Element {
  const toast = useToast();
  const lastToastedBookErrorRef = useRef<string | null>(null);
  useEffect(() => {
    if (bookRequestError && bookRequestError !== lastToastedBookErrorRef.current) {
      lastToastedBookErrorRef.current = bookRequestError;
      toast.error(bookRequestError);
    } else if (!bookRequestError) {
      lastToastedBookErrorRef.current = null;
    }
  }, [bookRequestError, toast]);

  const { groups, providers } = search;

  const musicLookupItems = useMemo(
    () =>
      groups
        .filter((group) => group.id === 'music')
        .flatMap((group) =>
          group.items
            .filter(isMusicItem)
            .map(musicLibraryQuery)
            .filter((query) => query !== null),
        ),
    [groups],
  );
  const musicLibraryFormats = useLibraryFormats({
    titles: musicLookupItems,
    local: NO_LOCAL_TITLES,
  });
  const libraryFormats = libraryFormatsProp ?? musicLibraryFormats;

  const visibleGroups = useMemo(() => {
    const matching = groups.filter(
      (group) => group.items.length > 0 && groupMatchesDomain(group, providers, domainFilter),
    );
    if (preferredDomain === undefined || domainFilter !== 'all') {
      return matching;
    }
    const isPreferred = (group: (typeof matching)[number]): boolean =>
      groupMatchesDomain(group, providers, preferredDomain);
    // Lower ranks lead; the sort is stable, so each bucket keeps provider order.
    const rank = (group: (typeof matching)[number]): number => {
      if (!isPreferred(group)) return 2;
      const owner = providers.find((provider) => provider.id === group.providerId);
      return preferLibrary && owner?.kind === 'library' ? 0 : 1;
    };
    return [...matching].sort((a, b) => rank(a) - rank(b));
  }, [groups, providers, domainFilter, preferredDomain, preferLibrary]);

  const rowKeys = useMemo(
    () => visibleGroups.map((group) => `search-${group.id}`),
    [visibleGroups],
  );

  const { focusedKey, registerRowRef } = useFocusedRow(rowKeys, {
    scrollContainerRef,
  });

  const filterChips = useMemo(
    () => [
      { id: 'all', label: `All (${search.totalCount})` },
      ...listSearchDomains(providers).map((domain) => ({
        id: domain.id,
        label: `${domain.label} (${countDomainItems(groups, providers, domain.id)})`,
      })),
    ],
    [groups, providers, search.totalCount],
  );

  const renderContext: SearchRenderContext = {
    // With no chip narrowing, renderers still see the current type, so an audiobook page
    // keeps offering audiobook requests.
    domainFilter: domainFilter === 'all' ? (preferredDomain ?? 'all') : domainFilter,
    focusedKey,
    registerRowRef,
    canRequest,
    onOpenSeerrDetail,
    onOpenMusicDetail,
    onOpenMusicLibraryAlbum,
    onOpenMusicLibraryArtist,
    onRequestMusicItem,
    musicRequestingId,
    onOpenLibraryBook,
    onOpenAudiobook,
    onOpenComic,
    onOpenPodcast,
    onOpenDiscoverBook,
    onOpenPerson,
    onRequestBook,
    requestingBookId,
    requestedBookIds,
    libraryFormats,
  };

  return (
    <div className="space-y-6 pb-6">
      {/* Compact Result Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-card border border-line-subtle bg-surface px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-ink-secondary">
            {search.loading ? (
              <span className="inline-flex items-center gap-1.5 text-amber">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Searching across services for &ldquo;{query.trim()}&rdquo;…
              </span>
            ) : (
              <>
                <span className="font-semibold text-ink">{search.totalCount}</span>{' '}
                {search.totalCount === 1 ? 'match' : 'matches'} for &ldquo;{query.trim()}&rdquo;
              </>
            )}
          </span>

          <div className="tape-transport-bay flex flex-wrap items-center gap-1">
            {filterChips.map((chip) => {
              const isSelected = domainFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => onChangeDomainFilter(chip.id)}
                  aria-pressed={isSelected}
                  className={`rounded-ctl px-2.5 py-1 font-mono text-micro font-semibold uppercase tracking-wider transition-colors ${
                    isSelected
                      ? 'bg-card-hover text-amber shadow-[inset_0_1px_0_rgb(var(--c-white)/0.06)]'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={onClearSearch}
          className="tape-deck-btn h-7 px-2.5 text-micro text-ink-secondary hover:text-ink"
        >
          Clear search
        </button>
      </div>

      {search.error && (
        <div
          role="alert"
          className="rounded-card border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {search.error}
        </div>
      )}

      {/* Loading Skeleton */}
      {search.loading && search.totalCount === 0 && (
        <div className="space-y-4" aria-label="Searching media services">
          <div className="h-5 w-44 animate-pulse rounded-ctl bg-elevated" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={`search-skeleton-${idx}`}
                className="aspect-[2/3] animate-pulse rounded-card border border-line-subtle bg-card"
              />
            ))}
          </div>
        </div>
      )}

      {/* Empty State */}
      {!search.loading && rowKeys.length === 0 && !search.error && (
        <div className="mx-auto my-8 max-w-md rounded-card border border-line bg-surface p-6 text-center">
          <SearchX className="mx-auto mb-3 h-8 w-8 text-ink-muted" aria-hidden="true" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-ink">No results found</h2>
          <p className="mt-1.5 text-xs text-ink-secondary">
            No matches for &ldquo;{query.trim()}&rdquo;
            {domainFilter !== 'all' ? ' in this category' : ' across connected services'}.
          </p>
          <button
            type="button"
            onClick={domainFilter !== 'all' ? () => onChangeDomainFilter('all') : onClearSearch}
            className="tape-deck-btn mt-4 px-3.5 py-1.5 text-micro text-amber"
          >
            {domainFilter !== 'all' ? 'Show all categories' : 'Clear search'}
          </button>
        </div>
      )}

      {/* Result Rows */}
      {rowKeys.length > 0 && (
        <div className="space-y-8">
          {visibleGroups.map((group) => (
            <Fragment key={group.id}>{group.render(renderContext)}</Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
