import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  BookOpen,
  ExternalLink,
  RefreshCw,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import { createDefaultRequestStatusRegistry } from '@homelobby/shared';
import type {
  BookRequestKind,
  BookRequestRecord,
  BookRequestStatus,
  BookSearchResult,
  BookSearchSort,
} from '@homelobby/shared';
import {
  deleteBookRequestById,
  fetchBookRequests,
  postBookRequest,
} from '../../../services/api';
import { searchShelfmarkBooks } from '../../../services/trackseerrApi';
import { AudiobookIcon } from '../../media';
import { ListRow, StatusChip, ToolButton, ToolTray, toneForRequestStatus } from '../../ui';

export interface ShelfmarkBooksPanelProps {
  readonly active: boolean;
  readonly isAdmin: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly externalSearchQuery?: string;
  readonly hideHeader?: boolean;
  readonly refreshTrigger?: number;
}

const BOOK_SORT_OPTIONS: ReadonlyArray<{ readonly value: BookSearchSort; readonly label: string }> = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'popularity', label: 'Popularity' },
  { value: 'rating', label: 'Rating' },
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'series_order', label: 'Series Order' },
];

const requestStatusRegistry = createDefaultRequestStatusRegistry();

const BOOK_REQUEST_STATUS_LABELS: Record<BookRequestStatus, string> = {
  available: 'Available',
  approved: 'Approved',
  rejected: 'Rejected',
  pending: 'Pending',
};

export interface BookRequestListRowProps {
  readonly req: BookRequestRecord;
  readonly shelfmarkSearchHref: string | null;
  readonly onCancel: (id: number) => void;
}

export function BookRequestListRow({ req, shelfmarkSearchHref, onCancel }: BookRequestListRowProps): JSX.Element {
  const media = req.coverUrl ? (
    <img
      src={req.coverUrl}
      alt=""
      loading="lazy"
      className="h-14 w-10 shrink-0 rounded-[3px] border border-line object-cover"
    />
  ) : (
    <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-[3px] border border-line bg-elevated text-amber">
      {req.kind === 'audiobook' ? (
        <AudiobookIcon className="h-4 w-4" aria-hidden="true" />
      ) : (
        <BookOpen className="h-4 w-4" aria-hidden="true" />
      )}
    </div>
  );
  const showCancel = req.status === 'pending';
  const tools =
    shelfmarkSearchHref || showCancel ? (
      <ToolTray>
        {shelfmarkSearchHref && (
          <a
            href={shelfmarkSearchHref}
            target="_blank"
            rel="noopener noreferrer"
            className="tape-deck-btn inline-flex min-h-[40px] sm:min-h-0 items-center gap-1 px-2.5 py-1 text-[11px] text-amber"
          >
            <span>Shelfmark</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        )}
        {showCancel && (
          <ToolButton variant="danger" icon={<Trash2 />} label="Cancel" onClick={() => onCancel(req.id)} />
        )}
      </ToolTray>
    ) : undefined;
  return (
    <ListRow
      media={media}
      tag={<StatusChip tone="neutral" label={req.kind} />}
      title={req.title}
      subtitle={req.authors.join(', ') || 'Unknown Author'}
      status={<StatusChip tone={toneForRequestStatus(requestStatusRegistry.map('books', req.status))} label={BOOK_REQUEST_STATUS_LABELS[req.status]} />}
      tools={tools}
    />
  );
}

export function ShelfmarkBooksPanel({
  active,
  isAdmin,
  csrfToken,
  userId,
  externalSearchQuery,
  hideHeader = false,
  refreshTrigger,
}: ShelfmarkBooksPanelProps): JSX.Element {
  const searchInputId = useId();
  const sortSelectId = useId();

  const [query, setQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [sort, setSort] = useState<BookSearchSort>('relevance');
  const [searchSource, setSearchSource] = useState<'shelfmark' | 'openlibrary' | null>(null);
  const [results, setResults] = useState<BookSearchResult[]>([]);
  const [requests, setRequests] = useState<BookRequestRecord[]>([]);
  const [shelfmarkUrl, setShelfmarkUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [requestingKey, setRequestingKey] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const searchSeqRef = useRef<number>(0);
  const effectiveQuery = externalSearchQuery !== undefined ? externalSearchQuery : query;

  const prevRefreshTriggerRef = useRef<number | undefined>(refreshTrigger);
  useEffect(() => {
    if (refreshTrigger !== undefined && refreshTrigger !== prevRefreshTriggerRef.current) {
      prevRefreshTriggerRef.current = refreshTrigger;
      setReloadTick((n) => n + 1);
    }
  }, [refreshTrigger]);

  useEffect(() => {
    searchSeqRef.current += 1;
    setResults([]);
    setSearchSource(null);
    setRequests([]);
    setShelfmarkUrl(null);
    setError(null);
  }, [userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(effectiveQuery.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [effectiveQuery]);

  useEffect(() => {
    if (!active || userId === null) {
      return;
    }
    let cancelled = false;

    fetchBookRequests()
      .then((res) => {
        if (!cancelled) {
          setRequests(res.requests);
          setShelfmarkUrl(res.shelfmarkUrl);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load book requests.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [active, userId, reloadTick]);

  useEffect(() => {
    if (!active || userId === null) {
      return;
    }
    if (debouncedQuery.length === 0) {
      setResults([]);
      setSearchSource(null);
      setLoading(false);
      return;
    }

    const seq = ++searchSeqRef.current;
    setLoading(true);
    setError(null);

    searchShelfmarkBooks(debouncedQuery, sort)
      .then((res) => {
        if (searchSeqRef.current !== seq) {
          return;
        }
        setSearchSource(res.source);
        setResults(res.results);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (searchSeqRef.current !== seq) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to search books.');
        setLoading(false);
      });
  }, [active, userId, debouncedQuery, sort, reloadTick]);

  const refresh = useCallback((): void => {
    setReloadTick((n) => n + 1);
  }, []);

  const handleRequestBook = useCallback(
    async (item: BookSearchResult, kind: BookRequestKind): Promise<void> => {
      if (!csrfToken) {
        setError('Session CSRF token missing. Please refresh.');
        return;
      }
      const key = `${item.externalId}:${kind}`;
      setRequestingKey(key);
      setError(null);
      try {
        const created = await postBookRequest(
          {
            kind,
            externalId: item.externalId,
            title: item.title,
            authors: item.authors,
            publishYear: item.publishYear,
            isbn: item.isbn,
            coverUrl: item.coverUrl,
            provider: item.provider ?? null,
            seriesName: item.seriesName ?? null,
            seriesPosition: item.seriesPosition ?? null,
            sourceUrl: item.sourceUrl ?? null,
            note: '',
          },
          csrfToken,
        );
        setRequests((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to submit book request.');
      } finally {
        setRequestingKey(null);
      }
    },
    [csrfToken],
  );

  const handleDelete = useCallback(
    async (id: number): Promise<void> => {
      if (!csrfToken) {
        return;
      }
      setError(null);
      try {
        await deleteBookRequestById(id, csrfToken);
        setRequests((prev) => prev.filter((r) => r.id !== id));
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to remove request.');
      }
    },
    [csrfToken],
  );

  return (
    <div className="space-y-4">
      {!hideHeader ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="relative min-w-[220px] flex-1">
            <label
              htmlFor={searchInputId}
              className="mb-1 block text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
            >
              Search Books &amp; Audiobooks
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <input
                id={searchInputId}
                name="shelfmarkSearch"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search title, author, series, or ISBN..."
                className="h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] pl-9 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
              />
            </div>
          </div>

          <div className="w-40">
            <label
              htmlFor={sortSelectId}
              className="mb-1 block text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
            >
              Sort By
            </label>
            <select
              id={sortSelectId}
              name="bookSearchSort"
              value={sort}
              onChange={(event) => setSort(event.target.value as BookSearchSort)}
              className="h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)] focus:border-amber focus:outline-none"
            >
              {BOOK_SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className="tape-deck-btn h-9 px-3 text-micro"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      ) : (
        <div
          role="group"
          aria-label="Sort book search results"
          className="flex items-center gap-1.5 overflow-x-auto py-0.5"
        >
          {BOOK_SORT_OPTIONS.map((opt) => {
            const activeSort = sort === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setSort(opt.value)}
                className={`h-7 shrink-0 whitespace-nowrap rounded-[3px] border px-2.5 text-micro font-semibold transition-colors ${
                  activeSort
                    ? 'border-amber bg-amber/15 text-amber'
                    : 'border-line bg-elevated text-ink-secondary hover:border-amber/40 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-[4px] border border-status-error/40 bg-status-error/10 px-4 py-2.5 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {effectiveQuery.trim().length > 0 && (
        <section aria-label="Book search results" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-amber">
              Search Results
            </h2>
            {searchSource && (
              <span className="rounded-[3px] border border-line bg-elevated px-2 py-0.5 text-micro font-semibold uppercase tracking-wider text-ink-secondary">
                Source: {searchSource === 'shelfmark' ? 'Shelfmark' : 'OpenLibrary'}
              </span>
            )}
          </div>

          {loading ? (
            <div className="rounded-[4px] border border-line-subtle bg-card p-5 text-center text-xs text-ink-secondary">
              Searching books...
            </div>
          ) : results.length === 0 ? (
            <div className="rounded-[4px] border border-line-subtle bg-card p-5 text-center text-xs text-ink-secondary">
              No books found for &ldquo;{effectiveQuery.trim()}&rdquo;.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6">
              {results.map((item) => {
                const ebookKey = `${item.externalId}:ebook`;
                const audioKey = `${item.externalId}:audiobook`;
                const ebookBusy = requestingKey === ebookKey;
                const audioBusy = requestingKey === audioKey;
                const seriesLabel = item.seriesName
                  ? item.seriesPosition !== null && item.seriesPosition !== undefined
                    ? `${item.seriesName} #${item.seriesPosition}`
                    : item.seriesName
                  : null;

                return (
                  <article
                    key={item.externalId}
                    className="flex flex-col overflow-hidden rounded-[4px] border border-line-subtle bg-card transition-colors hover:border-amber/40 hover:bg-card-hover"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden bg-elevated">
                      {item.coverUrl ? (
                        <img
                          src={item.coverUrl}
                          alt={`Cover for ${item.title}`}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-elevated">
                          <BookOpen className="h-8 w-8 text-amber/50" aria-hidden="true" />
                        </div>
                      )}
                      {seriesLabel && (
                        <span className="absolute left-1.5 top-1.5 max-w-[calc(100%-3.5rem)] truncate rounded-[3px] border border-amber/30 bg-obsidian/90 px-1.5 py-0.5 text-micro font-medium text-amber">
                          {seriesLabel}
                        </span>
                      )}
                      {item.rating && (
                        <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded-[3px] border border-line bg-obsidian/90 px-1.5 py-0.5 text-micro text-white">
                          <Star className="h-2.5 w-2.5 fill-amber text-amber" aria-hidden="true" />
                          <span>{item.rating}</span>
                        </span>
                      )}
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 p-2.5">
                      <div className="space-y-0.5">
                        <h3 className="line-clamp-2 text-xs font-semibold text-white">
                          {item.title}
                        </h3>
                        <p className="truncate text-micro text-ink-secondary">
                          {item.authors.join(', ') || 'Unknown Author'}
                          {item.publishYear ? ` · ${item.publishYear}` : ''}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={ebookBusy}
                          onClick={() => {
                            void handleRequestBook(item, 'ebook');
                          }}
                          className="tape-deck-btn h-7 justify-center px-1.5 text-micro text-amber"
                        >
                          <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{ebookBusy ? '...' : 'Ebook'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={audioBusy}
                          onClick={() => {
                            void handleRequestBook(item, 'audiobook');
                          }}
                          className="tape-deck-btn h-7 justify-center px-1.5 text-micro text-amber"
                        >
                          <AudiobookIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{audioBusy ? '...' : 'Audio'}</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section aria-label="Book request queue" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            My Book &amp; Audiobook Requests
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {effectiveQuery.trim().length === 0 && (
              <span className="text-micro text-[var(--text-muted)]">
                Use the search bar above to request an ebook or audiobook.
              </span>
            )}
            {isAdmin && shelfmarkUrl && (
              <a
                href={shelfmarkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="tape-deck-btn h-8 px-2.5 text-micro text-amber"
              >
                <span>Open Shelfmark</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>

        {requests.length === 0 ? (
          <div className="rounded-[4px] border border-line-subtle bg-card p-6 text-center">
            <BookOpen className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">
              No book requests yet
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Search above to request an ebook or audiobook for admin approval.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {requests.map((req) => (
              <BookRequestListRow
                key={req.id}
                req={req}
                shelfmarkSearchHref={
                  isAdmin && shelfmarkUrl ? `${shelfmarkUrl}/?q=${encodeURIComponent(req.title)}` : null
                }
                onCancel={(id) => {
                  void handleDelete(id);
                }}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
