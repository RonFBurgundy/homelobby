import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { ArrowLeft, Bookmark, Eye, FolderOpen, Layers, Search, X } from 'lucide-react';
import type { AudiobookCollection, AudiobookItem, AudiobookSort, SavedItem } from '@homelobby/shared';
import { EBOOK_FORMAT, useLibraryFormats, useLibraryGenres } from '../../hooks';
import { deleteSavedItem, fetchAudiobooks, fetchSavedItems, saveItem } from '../../services';
import { fetchAudiobookCollections } from '../../services/collectionsApi';
import { AudiobookCoverCard, AudiobookDetailModal, AudiobookIcon } from '../media';
import { sortAudiobooksBySeriesPosition } from '../media/AudiobookDetailModal';
import { ArtCard, OnboardingBanner, StatusChip, ToolButton, ViewToolbar, cardGridClass, useDensity } from '../ui';
import { LibraryGenresPanel } from './LibraryGenresPanel';
import { SeriesGapsPanel } from './SeriesGapsPanel';

const NO_LOCAL_TITLES: readonly string[] = [];

const AUDIOBOOK_SORT_OPTIONS: ReadonlyArray<{
  readonly id: AudiobookSort;
  readonly label: string;
}> = [
  { id: 'newest', label: 'Newest' },
  { id: 'title', label: 'Title' },
  { id: 'author', label: 'Author' },
];

export function findAudiobookSeries(
  item: AudiobookItem | null,
  seriesList: readonly AudiobookCollection[],
): AudiobookCollection | null {
  if (!item) {
    return null;
  }
  const byMembership = seriesList.find((series) =>
    series.items.some((entry) => entry.id === item.id),
  );
  if (byMembership) {
    return byMembership;
  }
  if (!item.seriesName) {
    return null;
  }
  const strippedName = item.seriesName.replace(/\s+#[\d.]+$/, '').trim();
  return (
    seriesList.find(
      (series) => series.name === item.seriesName || series.name === strippedName,
    ) ?? null
  );
}

export interface AudiobooksViewProps {
  readonly availableFeatures: ReadonlySet<string>;
  readonly userId: number | null;
  readonly csrfToken?: string | null;
  readonly isAdmin?: boolean;
  readonly onOpenAccount?: () => void;
}

export function AudiobooksView({ userId, csrfToken, isAdmin = false }: AudiobooksViewProps): JSX.Element {
  const [audiobooks, setAudiobooks] = useState<AudiobookItem[]>([]);
  const [audiobooksConfigured, setAudiobooksConfigured] = useState<boolean | null>(null);
  const [audiobooksLoading, setAudiobooksLoading] = useState<boolean>(false);
  const [audiobooksError, setAudiobooksError] = useState<string | null>(null);
  const [audiobookSort, setAudiobookSort] = useState<AudiobookSort>('newest');
  const [audiobookQuery, setAudiobookQuery] = useState<string>('');
  const [debouncedAudiobookQuery, setDebouncedAudiobookQuery] = useState<string>('');
  const [audiobooksRefreshTick, setAudiobooksRefreshTick] = useState<number>(0);
  const [selectedAudiobook, setSelectedAudiobook] = useState<AudiobookItem | null>(null);
  const [authorAudiobooks, setAuthorAudiobooks] = useState<AudiobookItem[]>([]);
  const [audiobookCollections, setAudiobookCollections] = useState<AudiobookCollection[]>([]);
  const [audiobookSeries, setAudiobookSeries] = useState<AudiobookCollection[]>([]);
  const [selectedAudiobookCollection, setSelectedAudiobookCollection] =
    useState<AudiobookCollection | null>(null);
  const [showCollectionFilter, setShowCollectionFilter] = useState<boolean>(false);
  const [collectionFilterQuery, setCollectionFilterQuery] = useState<string>('');
  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [showSaved, setShowSaved] = useState<boolean>(false);
  const [showGenres, setShowGenres] = useState<boolean>(false);
  const [showGaps, setShowGaps] = useState<boolean>(false);
  const searchId = useId();

  useEffect(() => {
    setSelectedAudiobookCollection(null);
    setShowCollectionFilter(false);
    setCollectionFilterQuery('');
  }, [userId]);

  useEffect(() => {
    if (userId === null) {
      setSavedItems([]);
      return;
    }
    let cancelled = false;
    void fetchSavedItems()
      .then((items) => {
        if (!cancelled) {
          setSavedItems(items.filter((entry) => entry.kind === 'audiobook'));
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.warn('[AudiobooksView] Failed to load saved audiobooks:', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId, audiobooksRefreshTick]);

  const savedIds = useMemo(
    () => new Set(savedItems.map((entry) => entry.itemId)),
    [savedItems],
  );

  const toggleSaved = useCallback(
    async (item: AudiobookItem): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      setSavedError(null);
      try {
        const items = savedIds.has(item.id)
          ? await deleteSavedItem('audiobook', item.id, csrfToken)
          : await saveItem(
              {
                kind: 'audiobook',
                itemId: item.id,
                title: item.title,
                authors: item.authors,
                coverUrl: item.coverUrl || null,
              },
              csrfToken,
            );
        setSavedItems(items.filter((entry) => entry.kind === 'audiobook'));
      } catch (err: unknown) {
        setSavedError(
          err instanceof Error ? err.message : 'Unable to update saved audiobooks.',
        );
      }
    },
    [csrfToken, savedIds],
  );

  const handleUnsave = useCallback(
    async (itemId: string): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      setSavedError(null);
      try {
        const items = await deleteSavedItem('audiobook', itemId, csrfToken);
        setSavedItems(items.filter((entry) => entry.kind === 'audiobook'));
      } catch (err: unknown) {
        setSavedError(
          err instanceof Error ? err.message : 'Unable to remove saved audiobook.',
        );
      }
    },
    [csrfToken],
  );

  useEffect(() => {
    if (userId === null) {
      setAudiobookCollections([]);
      setAudiobookSeries([]);
      return;
    }
    let cancelled = false;
    void fetchAudiobookCollections()
      .then((response) => {
        if (cancelled) {
          return;
        }
        setAudiobookCollections(response.configured ? response.collections : []);
        setAudiobookSeries(response.configured ? response.series : []);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.warn('[AudiobooksView] Failed to load audiobook collections:', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId, audiobooksRefreshTick]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedAudiobookQuery(audiobookQuery.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [audiobookQuery]);

  const loadAudiobooks = useCallback(async (): Promise<void> => {
    setAudiobooksLoading(true);
    setAudiobooksError(null);
    try {
      const response = await fetchAudiobooks({
        q: debouncedAudiobookQuery || undefined,
        sort: audiobookSort,
      });
      setAudiobooksConfigured(response.configured);
      setAudiobooks(response.items);
    } catch (err: unknown) {
      setAudiobooksError(
        err instanceof Error ? err.message : 'Unable to load audiobooks from Audiobookshelf.',
      );
    } finally {
      setAudiobooksLoading(false);
    }
  }, [audiobookSort, debouncedAudiobookQuery]);

  useEffect(() => {
    void loadAudiobooks();
  }, [loadAudiobooks, audiobooksRefreshTick]);

  const isGenresActive =
    showGenres &&
    !showSaved &&
    selectedAudiobookCollection === null &&
    audiobooksConfigured !== false;
  const libraryGenres = useLibraryGenres({
    enabled: isGenresActive,
    refreshTick: audiobooksRefreshTick,
  });

  const localFormatTitles = useMemo(
    () => ({
      ebook: NO_LOCAL_TITLES,
      audiobook: audiobooks.map((item) => item.title),
    }),
    [audiobooks],
  );
  const openTitles = useMemo(
    () =>
      selectedAudiobook !== null && selectedAudiobook.hasEbook === undefined
        ? [{ title: selectedAudiobook.title, authors: selectedAudiobook.authors }]
        : [],
    [selectedAudiobook],
  );
  const libraryFormats = useLibraryFormats({ titles: openTitles, local: localFormatTitles });

  const selectedAudiobookSeries = useMemo(
    () => findAudiobookSeries(selectedAudiobook, audiobookSeries),
    [selectedAudiobook, audiobookSeries],
  );
  const selectedAudiobookSeriesItems = useMemo(
    () =>
      selectedAudiobook && selectedAudiobookSeries
        ? sortAudiobooksBySeriesPosition(
            selectedAudiobookSeries.items.filter((entry) => entry.id !== selectedAudiobook.id),
          )
        : undefined,
    [selectedAudiobook, selectedAudiobookSeries],
  );

  useEffect(() => {
    setAuthorAudiobooks([]);
    if (selectedAudiobook === null) {
      return;
    }
    const firstAuthor = selectedAudiobook.authors[0]?.trim() ?? '';
    if (firstAuthor.length === 0) {
      return;
    }
    const normalizedAuthor = firstAuthor.toLowerCase();
    const currentItemId = selectedAudiobook.id;
    let cancelled = false;
    void fetchAudiobooks({ q: firstAuthor, limit: 24 })
      .then((response) => {
        if (cancelled) {
          return;
        }
        const matching = response.items.filter(
          (candidate) =>
            candidate.id !== currentItemId &&
            candidate.authors.some(
              (author) => author.trim().toLowerCase() === normalizedAuthor,
            ),
        );
        setAuthorAudiobooks(matching);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.warn('[AudiobooksView] Failed to load audiobooks by author:', err);
          setAuthorAudiobooks([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedAudiobook]);

  const selectedAudiobookSimilarItems = useMemo(() => {
    if (!selectedAudiobook || authorAudiobooks.length === 0) {
      return undefined;
    }
    const seriesIds = new Set((selectedAudiobookSeries?.items ?? []).map((entry) => entry.id));
    const filtered = authorAudiobooks.filter(
      (candidate) => candidate.id !== selectedAudiobook.id && !seriesIds.has(candidate.id),
    );
    return filtered.length > 0 ? filtered.slice(0, 10) : undefined;
  }, [selectedAudiobook, authorAudiobooks, selectedAudiobookSeries]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 empty:hidden [&:not(:empty)]:pb-3">
        <OnboardingBanner placement="audiobooks" csrfToken={csrfToken ?? null} />
      </div>
      <ViewToolbar
        right={
          <>
            <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
              <label htmlFor={searchId} className="sr-only">
                Search audiobooks
              </label>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <input
                id={searchId}
                name="audiobookSearch"
                type="search"
                aria-label="Search audiobooks"
                value={audiobookQuery}
                onChange={(event) => {
                  setSelectedAudiobookCollection(null);
                  setShowCollectionFilter(false);
                  setCollectionFilterQuery('');
                  setShowSaved(false);
                  setShowGenres(false);
                  setShowGaps(false);
                  setAudiobookQuery(event.target.value);
                }}
                placeholder="Search audiobooks..."
                className="h-8 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
              />
            </div>
            {(audiobookCollections.length > 0 || audiobookSeries.length > 0) && (
              <AudiobookCollectionFilterControl
                collections={audiobookCollections}
                series={audiobookSeries}
                selected={selectedAudiobookCollection}
                open={showCollectionFilter}
                query={collectionFilterQuery}
                onQueryChange={setCollectionFilterQuery}
                onToggle={() => {
                  if (selectedAudiobookCollection !== null) {
                    setSelectedAudiobookCollection(null);
                    setShowCollectionFilter(false);
                    setCollectionFilterQuery('');
                    return;
                  }
                  setShowCollectionFilter((prev) => {
                    if (prev) {
                      setCollectionFilterQuery('');
                    }
                    return !prev;
                  });
                }}
                onClose={() => {
                  setShowCollectionFilter(false);
                  setCollectionFilterQuery('');
                }}
                onSelect={(item) => {
                  setShowSaved(false);
                  setShowGenres(false);
                  setShowGaps(false);
                  setSelectedAudiobookCollection(item);
                  setShowCollectionFilter(false);
                  setCollectionFilterQuery('');
                }}
                onClear={() => {
                  setShowSaved(false);
                  setShowGenres(false);
                  setShowGaps(false);
                  setSelectedAudiobookCollection(null);
                  setShowCollectionFilter(false);
                  setCollectionFilterQuery('');
                }}
              />
            )}
          </>
        }
        onRefresh={() => setAudiobooksRefreshTick((n) => n + 1)}
        refreshing={
          audiobooksLoading ||
          (isGenresActive && (libraryGenres.loading || libraryGenres.itemsLoading))
        }
        refreshLabel="Refresh audiobooks"
      />

      <div className="flex shrink-0 flex-col border-b border-line-subtle py-2">
        <div
          role="group"
          aria-label="Audiobook sort"
          className="tape-transport-bay flex max-w-full items-center gap-1 overflow-x-auto"
        >
          {AUDIOBOOK_SORT_OPTIONS.map((option) => {
            const engaged =
              !showSaved &&
              !showGenres &&
              !showGaps &&
              audiobookSort === option.id &&
              selectedAudiobookCollection === null;
            return (
              <button
                key={option.id}
                type="button"
                data-active={engaged}
                onClick={() => {
                  setSelectedAudiobookCollection(null);
                  setShowCollectionFilter(false);
                  setCollectionFilterQuery('');
                  setShowSaved(false);
                  setShowGenres(false);
                  setShowGaps(false);
                  setAudiobookSort(option.id);
                }}
                className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
              >
                {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
                <span>{option.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            data-active={showGenres && !showSaved && selectedAudiobookCollection === null}
            aria-pressed={showGenres && !showSaved && selectedAudiobookCollection === null}
            onClick={() => {
              setSelectedAudiobookCollection(null);
              setShowCollectionFilter(false);
              setCollectionFilterQuery('');
              setShowSaved(false);
              setShowGaps(false);
              setShowGenres(true);
            }}
            className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
          >
            {showGenres && !showSaved && selectedAudiobookCollection === null && (
              <span className="tape-deck-indicator" aria-hidden="true" />
            )}
            <span>Genres</span>
          </button>
          <button
            type="button"
            data-active={showSaved && selectedAudiobookCollection === null}
            aria-pressed={showSaved && selectedAudiobookCollection === null}
            onClick={() => {
              setSelectedAudiobookCollection(null);
              setShowCollectionFilter(false);
              setCollectionFilterQuery('');
              setShowGenres(false);
              setShowGaps(false);
              setShowSaved(true);
            }}
            className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
          >
            {showSaved && selectedAudiobookCollection === null && (
              <span className="tape-deck-indicator" aria-hidden="true" />
            )}
            <span>Saved ({savedItems.length})</span>
          </button>
          <button
            type="button"
            data-active={showGaps && selectedAudiobookCollection === null}
            aria-pressed={showGaps && selectedAudiobookCollection === null}
            onClick={() => {
              setSelectedAudiobookCollection(null);
              setShowCollectionFilter(false);
              setCollectionFilterQuery('');
              setShowGenres(false);
              setShowSaved(false);
              setShowGaps(true);
            }}
            className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
          >
            {showGaps && selectedAudiobookCollection === null && (
              <span className="tape-deck-indicator" aria-hidden="true" />
            )}
            <span>Missing</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pt-4">
        {savedError && (
          <div
            role="alert"
            className="mb-4 rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
          >
            {savedError}
          </div>
        )}
        {selectedAudiobookCollection !== null ? (
          <AudiobookCollectionView
            collection={selectedAudiobookCollection}
            onBack={() => setSelectedAudiobookCollection(null)}
            onOpen={setSelectedAudiobook}
            savedIds={savedIds}
            onToggleSaved={(item) => {
              void toggleSaved(item);
            }}
            saveDisabled={!csrfToken}
          />
        ) : showGaps ? (
          <SeriesGapsPanel format="audiobook" csrfToken={csrfToken ?? null} isAdmin={isAdmin} />
        ) : showSaved ? (
          <SavedAudiobooksGrid
            items={savedItems}
            onUnsave={(itemId) => {
              void handleUnsave(itemId);
            }}
            saveDisabled={!csrfToken}
          />
        ) : showGenres && audiobooksConfigured !== false ? (
          <LibraryGenresPanel
            format="audiobook"
            genres={libraryGenres.genres}
            loading={libraryGenres.loading}
            error={libraryGenres.error}
            selectedGenre={libraryGenres.selectedGenre}
            items={libraryGenres.items}
            itemsLoading={libraryGenres.itemsLoading}
            itemsError={libraryGenres.itemsError}
            onSelectGenre={libraryGenres.selectGenre}
            onBack={libraryGenres.clearGenre}
          />
        ) : (
          <AudiobooksGridSection
            items={audiobooks}
            configured={audiobooksConfigured}
            loading={audiobooksLoading}
            error={audiobooksError}
            showingSearch={debouncedAudiobookQuery.length > 0}
            onOpen={setSelectedAudiobook}
            savedIds={savedIds}
            onToggleSaved={(item) => {
              void toggleSaved(item);
            }}
            saveDisabled={!csrfToken}
          />
        )}
      </div>

      <AudiobookDetailModal
        item={selectedAudiobook}
        onClose={() => setSelectedAudiobook(null)}
        csrfToken={csrfToken ?? null}
        saved={selectedAudiobook !== null && savedIds.has(selectedAudiobook.id)}
        onToggleSaved={
          selectedAudiobook
            ? () => {
                void toggleSaved(selectedAudiobook);
              }
            : undefined
        }
        saveDisabled={!csrfToken}
        hasEbook={
          selectedAudiobook?.hasEbook ??
          (selectedAudiobook !== null &&
            libraryFormats.has(selectedAudiobook.title, EBOOK_FORMAT, selectedAudiobook.authors))
        }
        ebookLookupPending={
          selectedAudiobook !== null &&
          selectedAudiobook.hasEbook === undefined &&
          libraryFormats.isPending(selectedAudiobook.title, EBOOK_FORMAT, selectedAudiobook.authors)
        }
        seriesTitle={selectedAudiobookSeries?.name}
        seriesItems={selectedAudiobookSeriesItems}
        onOpenSeriesItem={setSelectedAudiobook}
        similarItems={selectedAudiobookSimilarItems}
        onOpenSimilarItem={setSelectedAudiobook}
      />
    </div>
  );
}

export interface AudiobookCollectionFilterControlProps {
  readonly collections: readonly AudiobookCollection[];
  readonly series: readonly AudiobookCollection[];
  readonly selected: AudiobookCollection | null;
  readonly open: boolean;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onToggle: () => void;
  readonly onClose: () => void;
  readonly onSelect: (item: AudiobookCollection) => void;
  readonly onClear: () => void;
}

export function AudiobookCollectionFilterControl({
  collections,
  series,
  selected,
  open,
  query,
  onQueryChange,
  onToggle,
  onClose,
  onSelect,
  onClear,
}: AudiobookCollectionFilterControlProps): JSX.Element {
  const isFiltered = selected !== null;
  return (
    <div
      className="relative shrink-0"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          onClose();
        }
      }}
    >
      <button
        type="button"
        data-active={isFiltered}
        aria-expanded={open}
        aria-label="Filter by collection or series"
        onClick={onToggle}
        className={`tape-deck-btn inline-flex h-8 shrink-0 items-center gap-1.5 px-2.5 text-micro sm:text-xs ${
          isFiltered ? 'border-amber text-amber' : ''
        }`}
      >
        {isFiltered && <span className="tape-deck-indicator" aria-hidden="true" />}
        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
        {isFiltered && <span className="tabular-nums">(1)</span>}
      </button>
      {open && (
        <AudiobookCollectionFilterDropdown
          collections={collections}
          series={series}
          selected={selected}
          query={query}
          onQueryChange={onQueryChange}
          onSelect={onSelect}
          onClear={onClear}
        />
      )}
    </div>
  );
}

export interface AudiobookCollectionFilterDropdownProps {
  readonly collections: readonly AudiobookCollection[];
  readonly series: readonly AudiobookCollection[];
  readonly selected: AudiobookCollection | null;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onSelect: (item: AudiobookCollection) => void;
  readonly onClear: () => void;
}

export function AudiobookCollectionFilterDropdown({
  collections,
  series,
  selected,
  query,
  onQueryChange,
  onSelect,
  onClear,
}: AudiobookCollectionFilterDropdownProps): JSX.Element {
  const filterSearchId = useId();
  const normalizedQuery = query.trim().toLowerCase();
  const filteredCollections = normalizedQuery
    ? collections.filter((collection) => collection.name.toLowerCase().includes(normalizedQuery))
    : collections;
  const filteredSeries = normalizedQuery
    ? series.filter((entry) => entry.name.toLowerCase().includes(normalizedQuery))
    : series;
  const hasMatches = filteredCollections.length > 0 || filteredSeries.length > 0;

  return (
    <div
      role="region"
      aria-label="Collections and series filter"
      className="absolute right-0 top-full z-30 mt-1.5 w-72 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)] p-2 shadow-lg sm:w-80"
    >
      <div className="relative">
        <label htmlFor={filterSearchId} className="sr-only">
          Filter collections and series
        </label>
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
          aria-hidden="true"
        />
        <input
          id={filterSearchId}
          name="audiobookCollectionFilterSearch"
          type="search"
          aria-label="Filter collections and series"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Filter collections & series..."
          className="h-8 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
        />
      </div>
      {selected !== null && (
        <button
          type="button"
          onClick={onClear}
          className="tape-deck-btn mt-2 h-7 w-full justify-center px-2.5 text-micro text-amber"
        >
          <X className="h-3 w-3" aria-hidden="true" />
          <span>Clear filter</span>
        </button>
      )}
      <div className="mt-2 max-h-64 overflow-y-auto">
        {hasMatches ? (
          <AudiobookCollectionsStrip
            collections={filteredCollections}
            series={filteredSeries}
            selected={selected}
            onSelect={onSelect}
          />
        ) : (
          <p className="px-2 py-3 text-center text-xs text-[var(--text-muted)]">
            No matching collections or series.
          </p>
        )}
      </div>
    </div>
  );
}

export function AudiobookCollectionsStrip({
  collections,
  series,
  selected,
  onSelect,
}: {
  readonly collections: readonly AudiobookCollection[];
  readonly series: readonly AudiobookCollection[];
  readonly selected: AudiobookCollection | null;
  readonly onSelect: (item: AudiobookCollection) => void;
}): JSX.Element {
  return (
    <div
      role="group"
      aria-label="Audiobook Collections and Series"
      className="flex flex-col gap-1"
    >
      {collections.map((collection) => {
        const engaged = selected?.kind === 'collection' && selected.id === collection.id;
        return (
          <button
            key={`collection-${collection.id}`}
            type="button"
            data-active={engaged}
            onClick={() => onSelect(collection)}
            className={`tape-deck-btn h-7 w-full justify-start whitespace-nowrap px-2.5 text-micro ${
              engaged ? 'border-amber text-amber' : ''
            }`}
          >
            {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
            <FolderOpen className="h-3 w-3 shrink-0 text-amber/80" aria-hidden="true" />
            <span className="truncate">
              {collection.name} ({collection.itemCount})
            </span>
          </button>
        );
      })}
      {series.map((entry) => {
        const engaged = selected?.kind === 'series' && selected.id === entry.id;
        return (
          <button
            key={`series-${entry.id}`}
            type="button"
            data-active={engaged}
            onClick={() => onSelect(entry)}
            className={`tape-deck-btn h-7 w-full justify-start whitespace-nowrap px-2.5 text-micro ${
              engaged ? 'border-amber text-amber' : ''
            }`}
          >
            {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
            <Layers className="h-3 w-3 shrink-0 text-amber/80" aria-hidden="true" />
            <span className="truncate">
              {entry.name} ({entry.itemCount})
            </span>
          </button>
        );
      })}
    </div>
  );
}

function AudiobookCollectionView({
  collection,
  onBack,
  onOpen,
  savedIds,
  onToggleSaved,
  saveDisabled,
}: {
  readonly collection: AudiobookCollection;
  readonly onBack: () => void;
  readonly onOpen: (item: AudiobookItem) => void;
  readonly savedIds: ReadonlySet<string>;
  readonly onToggleSaved: (item: AudiobookItem) => void;
  readonly saveDisabled: boolean;
}): JSX.Element {
  const density = useDensity();
  const prefix = collection.kind === 'collection' ? 'Collection' : 'Series';

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {collection.kind === 'collection' ? (
              <FolderOpen className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            ) : (
              <Layers className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            )}
            <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {prefix}: {collection.name}
            </h2>
          </div>
          {collection.description && collection.description.trim().length > 0 && (
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{collection.description}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onBack}
          className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro text-amber"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to All Audiobooks</span>
        </button>
      </div>

      {collection.items.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            No audiobooks in this {collection.kind} yet
          </p>
        </div>
      ) : (
        <div className={cardGridClass(density, 'poster')}>
          {collection.items.map((item) => (
            <AudiobookCoverCard
              key={item.id}
              item={item}
              saved={savedIds.has(item.id)}
              onToggleSaved={onToggleSaved}
              saveDisabled={saveDisabled}
              onOpen={onOpen}
            />
          ))}
        </div>
      )}
    </>
  );
}

export interface SavedAudiobooksGridProps {
  readonly items: readonly SavedItem[];
  readonly onUnsave: (itemId: string) => void;
  readonly saveDisabled?: boolean;
}

export function SavedAudiobooksGrid({
  items,
  onUnsave,
  saveDisabled = false,
}: SavedAudiobooksGridProps): JSX.Element {
  const density = useDensity();
  if (items.length === 0) {
    return (
      <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
        <Bookmark className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
        <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">Nothing saved yet.</p>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Save any audiobook from the library or detail view to keep your listening list here.
        </p>
      </div>
    );
  }

  return (
    <div className={cardGridClass(density, 'poster')}>
      {items.map((item) => (
        <ArtCard
          key={item.itemId}
          aspect="square"
          imageUrl={item.coverUrl}
          imageAlt={`Cover for ${item.title}`}
          placeholderIcon={<AudiobookIcon className="h-10 w-10 text-amber/60" aria-hidden="true" />}
          title={item.title}
          subtitle={item.authors.join(', ') || 'Unknown Author'}
          tag={<StatusChip tone="neutral" label="AUDIOBOOK" />}
          tools={
            <ToolButton
              icon={<Bookmark className="fill-current text-amber" />}
              label="Unsave"
              ariaLabel={`Remove ${item.title} from saved`}
              ariaPressed={true}
              variant="accent"
              disabled={saveDisabled}
              onClick={() => onUnsave(item.itemId)}
            />
          }
        />
      ))}
    </div>
  );
}

function AudiobooksGridSection({
  items,
  configured,
  loading,
  error,
  showingSearch,
  onOpen,
  savedIds,
  onToggleSaved,
  saveDisabled,
}: {
  readonly items: readonly AudiobookItem[];
  readonly configured: boolean | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly showingSearch: boolean;
  readonly onOpen: (item: AudiobookItem) => void;
  readonly savedIds: ReadonlySet<string>;
  readonly onToggleSaved: (item: AudiobookItem) => void;
  readonly saveDisabled: boolean;
}): JSX.Element {
  const density = useDensity();
  return (
    <>
      {error && (
        <div
          role="alert"
          className="mb-4 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {configured === false ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
          <AudiobookIcon className="mx-auto h-8 w-8 text-amber/70" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">
            Audiobookshelf is not configured yet
          </p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Set AUDIOBOOKSHELF_URL and AUDIOBOOKSHELF_API_KEY on the Home Lobby container to
            browse and download audiobooks directly here.
          </p>
        </div>
      ) : loading && items.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
          Loading audiobooks...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            {showingSearch ? 'No matching audiobooks found' : 'No audiobooks in library yet'}
          </p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            {showingSearch
              ? 'Try a different title, author, narrator, or clear the search box.'
              : 'Check back once audiobooks are added to your Audiobookshelf library.'}
          </p>
        </div>
      ) : (
        <div className={cardGridClass(density, 'poster')}>
          {items.map((item) => (
            <AudiobookCoverCard
              key={item.id}
              item={item}
              saved={savedIds.has(item.id)}
              onToggleSaved={onToggleSaved}
              saveDisabled={saveDisabled}
              onOpen={onOpen}
            />
          ))}
        </div>
      )}
    </>
  );
}
