import { useCallback, useEffect, useId, useState } from 'react';
import { BookOpenText, Search } from 'lucide-react';
import type { ComicBook, ComicLibrary, ComicSeries } from '@homelobby/shared';
import { fetchComicSeries, fetchComics } from '../../services';
import { ViewToolbar, cardGridClass, useDensity } from '../ui';
import { ComicSeriesDetailModal, ComicSeriesGrid } from './comics/ComicParts';

const PAGE_SIZE = 24;
const BOOK_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function libraryValue(library: ComicLibrary): string {
  return `${library.sourceId}:${library.id}`;
}

export function ComicsView(): JSX.Element {
  const density = useDensity();
  const searchId = useId();
  const libraryId = useId();
  const [query, setQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [library, setLibrary] = useState<string>('');
  const [libraries, setLibraries] = useState<ComicLibrary[]>([]);
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [series, setSeries] = useState<ComicSeries[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [page, setPage] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<ComicSeries | null>(null);
  const [books, setBooks] = useState<ComicBook[]>([]);
  const [totalBooks, setTotalBooks] = useState<number>(0);
  const [booksMore, setBooksMore] = useState<boolean>(false);
  const [booksLoading, setBooksLoading] = useState<boolean>(false);
  const [booksError, setBooksError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchComics({ q: debouncedQuery, page: 0, limit: PAGE_SIZE, ...(library ? { library } : {}) })
      .then((result) => {
        if (cancelled) return;
        setSeries(result.items);
        setLibraries(result.libraries);
        setConfigured(result.configured);
        setHasMore(result.hasMore);
        setPage(0);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(messageOf(err, 'Unable to load comics.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, library, refreshTick]);

  const loadMoreSeries = useCallback((): void => {
    const nextPage = page + 1;
    setLoading(true);
    void fetchComics({ q: debouncedQuery, page: nextPage, limit: PAGE_SIZE, ...(library ? { library } : {}) })
      .then((result) => {
        setSeries((prev) => {
          const seen = new Set(prev.map((s) => `${s.sourceId}:${s.id}`));
          return [...prev, ...result.items.filter((s) => !seen.has(`${s.sourceId}:${s.id}`))];
        });
        setHasMore(result.hasMore);
        setPage(nextPage);
      })
      .catch((err: unknown) => setError(messageOf(err, 'Unable to load more comics.')))
      .finally(() => setLoading(false));
  }, [debouncedQuery, library, page]);

  const loadBooks = useCallback((entry: ComicSeries, offset: number): void => {
    setBooksLoading(true);
    setBooksError(null);
    void fetchComicSeries(entry.sourceId, entry.id, { offset, limit: BOOK_PAGE_SIZE })
      .then((detail) => {
        setBooks((prev) => (offset === 0 ? detail.books : [...prev, ...detail.books]));
        setTotalBooks(detail.totalBooks);
        setBooksMore(detail.hasMore);
      })
      .catch((err: unknown) => setBooksError(messageOf(err, 'Unable to load books.')))
      .finally(() => setBooksLoading(false));
  }, []);

  const openSeries = useCallback(
    (entry: ComicSeries): void => {
      setSelected(entry);
      setBooks([]);
      setTotalBooks(entry.bookCount);
      setBooksMore(false);
      loadBooks(entry, 0);
    },
    [loadBooks],
  );

  const closeSeries = useCallback((): void => setSelected(null), []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewToolbar
        left={
          libraries.length > 1 ? (
            <div className="flex items-center gap-2">
              <label htmlFor={libraryId} className="sr-only">
                Library
              </label>
              <select
                id={libraryId}
                name="comicLibrary"
                value={library}
                onChange={(event) => setLibrary(event.target.value)}
                className="h-8 rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] focus:border-amber focus:outline-none"
              >
                <option value="">All libraries</option>
                {libraries.map((entry) => (
                  <option key={libraryValue(entry)} value={libraryValue(entry)}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </div>
          ) : undefined
        }
        right={
          <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
            <label htmlFor={searchId} className="sr-only">
              Search comics
            </label>
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              id={searchId}
              name="comicSearch"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search comics..."
              className="h-8 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
            />
          </div>
        }
        onRefresh={() => setRefreshTick((n) => n + 1)}
        refreshing={loading}
        refreshLabel="Refresh comics"
      />

      <div className="min-h-0 flex-1 overflow-y-auto pt-4">
        {error ? (
          <div
            role="alert"
            className="mb-4 rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
          >
            {error}
          </div>
        ) : null}
        {series.length > 0 ? (
          <ComicSeriesGrid series={series} gridClass={cardGridClass(density, 'poster')} onOpen={openSeries} />
        ) : !loading && !error ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center text-xs text-[var(--text-muted)]">
            <BookOpenText className="h-8 w-8 text-amber/60" aria-hidden="true" />
            <p>
              {configured === false
                ? 'No comics library is available.'
                : debouncedQuery
                  ? 'No comics match your search.'
                  : 'No comics found.'}
            </p>
          </div>
        ) : null}
        {loading && series.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]" role="status">
            Loading comics...
          </p>
        ) : null}
        {hasMore && !loading ? (
          <div className="mt-4 flex justify-center">
            <button type="button" onClick={loadMoreSeries} className="tape-deck-btn h-9 px-4 text-xs">
              Load more comics
            </button>
          </div>
        ) : null}
      </div>

      {selected ? (
        <ComicSeriesDetailModal
          series={selected}
          books={books}
          totalBooks={totalBooks}
          loading={booksLoading}
          error={booksError}
          hasMore={booksMore}
          onLoadMore={() => loadBooks(selected, books.length)}
          onClose={closeSeries}
        />
      ) : null}
    </div>
  );
}
