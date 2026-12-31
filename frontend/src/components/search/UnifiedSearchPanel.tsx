import { useCallback, useMemo, type RefObject } from 'react';
import type {
  BookDiscoverItem,
  BookRequestKind,
  BookSearchResult,
  MusicDiscoveryItem,
} from '@homelobby/shared';
import { discoverBookRef } from '../../detail';
import { createDetailOpeners, type OpenDetailFn } from '../../discover/detailOpeners';
import type { LibraryFormatsLookup } from '../../hooks/useLibraryFormats';
import { useUnifiedSearch, type UseUnifiedSearchResult } from '../../hooks/useUnifiedSearch';
import type { SearchRegistry } from '../../search';
import { DiscoverSearchResults, type SearchDomainFilter } from '../views/DiscoverSearchResults';

const NO_REQUESTED_BOOKS: ReadonlySet<string> = new Set<string>();
const noopAsync = (): Promise<void> => Promise.resolve();

export interface UnifiedSearchPanelProps {
  readonly query: string;
  /** Feature ids the server has configured. */
  readonly available: ReadonlySet<string>;
  readonly enabled: boolean;
  readonly domainFilter: SearchDomainFilter;
  readonly onChangeDomainFilter: (filter: SearchDomainFilter) => void;
  readonly onClearSearch: () => void;
  readonly scrollContainerRef: RefObject<HTMLDivElement | null>;
  readonly canRequest: boolean;
  /** `openDetail` of the page's own detail host, the one its `DetailHost` renders. */
  readonly openDetail: OpenDetailFn;
  /**
   * Search state the page already holds (for its toolbar, say). When given, the panel renders it
   * and runs no search of its own.
   */
  readonly search?: UseUnifiedSearchResult;
  /** Providers to search when `search` is not given; defaults to the built-in registry. */
  readonly registry?: SearchRegistry;
  readonly onRequestBook?: (book: BookSearchResult, kind: BookRequestKind) => Promise<void>;
  readonly requestingBookId?: string | null;
  readonly requestedBookIds?: ReadonlySet<string>;
  readonly bookRequestError?: string | null;
  readonly onRequestMusicItem?: (item: MusicDiscoveryItem) => Promise<void>;
  readonly musicRequestingId?: string | null;
  /** Left out, the results look up library formats themselves. */
  readonly libraryFormats?: LibraryFormatsLookup;
  /** Search domain whose rows lead; every other row still shows. */
  readonly preferredDomain?: string;
  /** Library rows of the preferred domain lead its other rows. */
  readonly preferLibrary?: boolean;
}

type PanelResultsProps = UnifiedSearchPanelProps & { readonly search: UseUnifiedSearchResult };

function PanelResults({
  query,
  search,
  domainFilter,
  onChangeDomainFilter,
  onClearSearch,
  scrollContainerRef,
  canRequest,
  openDetail,
  onRequestBook = noopAsync,
  requestingBookId = null,
  requestedBookIds = NO_REQUESTED_BOOKS,
  bookRequestError = null,
  onRequestMusicItem = noopAsync,
  musicRequestingId = null,
  libraryFormats,
  preferredDomain,
  preferLibrary = false,
}: PanelResultsProps): JSX.Element {
  const openers = useMemo(() => createDetailOpeners(openDetail), [openDetail]);
  const handleOpenDiscoverBook = useCallback(
    (book: BookDiscoverItem, kind: BookRequestKind) => {
      openDetail(discoverBookRef(book, kind));
    },
    [openDetail],
  );

  return (
    <DiscoverSearchResults
      query={query}
      search={search}
      domainFilter={domainFilter}
      onChangeDomainFilter={onChangeDomainFilter}
      onClearSearch={onClearSearch}
      scrollContainerRef={scrollContainerRef}
      onOpenSeerrDetail={openers.openSeerrDetail}
      onOpenMusicDetail={openers.openMusicDetail}
      onOpenMusicLibraryAlbum={openers.openMusicLibraryAlbum}
      onOpenMusicLibraryArtist={openers.openMusicLibraryArtist}
      onRequestMusicItem={onRequestMusicItem}
      musicRequestingId={musicRequestingId}
      onOpenLibraryBook={openers.openBook}
      onOpenAudiobook={openers.openAudiobook}
      onOpenComic={openers.openComic}
      onOpenPodcast={openers.openPodcast}
      onOpenDiscoverBook={handleOpenDiscoverBook}
      onOpenPerson={openDetail}
      onRequestBook={onRequestBook}
      requestingBookId={requestingBookId}
      requestedBookIds={requestedBookIds}
      bookRequestError={bookRequestError}
      canRequest={canRequest}
      {...(libraryFormats !== undefined ? { libraryFormats } : {})}
      {...(preferredDomain !== undefined ? { preferredDomain } : {})}
      preferLibrary={preferLibrary}
    />
  );
}

function SelfSearchingResults(props: UnifiedSearchPanelProps): JSX.Element {
  const { query, enabled, available, registry } = props;
  const search = useUnifiedSearch({
    query,
    enabled,
    available,
    ...(registry !== undefined ? { registry } : {}),
  });
  return <PanelResults {...props} search={search} />;
}

/** Library and requestable results from every registered search provider. No input box. */
export function UnifiedSearchPanel(props: UnifiedSearchPanelProps): JSX.Element {
  const { search } = props;
  return search !== undefined ? (
    <PanelResults {...props} search={search} />
  ) : (
    <SelfSearchingResults {...props} />
  );
}
