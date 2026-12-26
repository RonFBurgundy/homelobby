import { useEffect, useState } from 'react';
import { BookOpenText, Loader2 } from 'lucide-react';
import type {
  ComicBook,
  ComicItem,
  ComicSeries,
  LibraryFormatMatch,
} from '@homelobby/shared';
import {
  RowActions,
  TitleToolRow,
  comicBookActionTarget,
  comicSeriesActionTarget,
} from '../../../actions';
import { fetchLibraryItem } from '../../../services';
import { LibraryFormatsPanel } from '../../media';
import { ArtCard, ListRow, Modal, StatusChip } from '../../ui';
import { comicBookFacts, comicBookNumberLabel } from './comicFormat';

/** Saved-item key for a comic series (`<sourceId>:<seriesId>`). */
export function comicSavedId(series: Pick<ComicSeries, 'sourceId' | 'id'>): string {
  return `${series.sourceId}:${series.id}`;
}

export interface ComicSeriesCardProps {
  readonly series: ComicSeries;
  readonly onOpen: (series: ComicSeries) => void;
  readonly priority?: boolean;
}

export function ComicSeriesCard({
  series,
  onOpen,
  priority = false,
}: ComicSeriesCardProps): JSX.Element {
  return (
    <ArtCard
      aspect="book"
      imageUrl={series.coverUrl}
      imageAlt={`Cover for ${series.title}`}
      placeholderIcon={<BookOpenText className="h-10 w-10 text-amber/60" aria-hidden="true" />}
      title={series.title}
      subtitle={series.authors[0] ?? series.publisher ?? 'Unknown creator'}
      priority={priority}
      tag={<StatusChip tone="neutral" label="COMIC" />}
      meta={
        series.bookCount > 0 ? (
          <p className="font-mono text-amber">
            {series.bookCount} {series.bookCount === 1 ? 'book' : 'books'}
          </p>
        ) : undefined
      }
      onOpen={() => onOpen(series)}
    />
  );
}

export interface ComicSeriesGridProps {
  readonly series: readonly ComicSeries[];
  readonly gridClass: string;
  readonly onOpen: (series: ComicSeries) => void;
}

export function ComicSeriesGrid({
  series,
  gridClass,
  onOpen,
}: ComicSeriesGridProps): JSX.Element {
  return (
    <div className={gridClass}>
      {series.map((entry, index) => (
        <ComicSeriesCard
          key={comicSavedId(entry)}
          series={entry}
          onOpen={onOpen}
          priority={index < 6}
        />
      ))}
    </div>
  );
}

export interface ComicBookListProps {
  readonly books: readonly ComicBook[];
  readonly series?: ComicSeries;
}

/** Reading-order book rows; titles are text nodes only, downloads go through HomeLobby routes. */
export function ComicBookList({ books, series }: ComicBookListProps): JSX.Element {
  return (
    <ul className="space-y-2" aria-label="Books">
      {books.map((book) => {
        const number = comicBookNumberLabel(book.number);
        const facts = comicBookFacts(book);
        return (
          <ListRow
            key={book.id}
            title={book.title}
            subtitle={facts.length > 0 ? facts.join(' · ') : undefined}
            tag={number ? <StatusChip tone="neutral" label={number} /> : undefined}
            tools={<RowActions target={comicBookActionTarget(book, series)} />}
          />
        );
      })}
    </ul>
  );
}

export interface ComicSeriesDetailModalProps {
  readonly series: ComicSeries;
  readonly books: readonly ComicBook[];
  readonly totalBooks: number;
  readonly loading: boolean;
  readonly error: string | null;
  readonly hasMore: boolean;
  readonly onLoadMore: () => void;
  readonly onClose: () => void;
  readonly csrfToken?: string | null;
}

export function ComicSeriesDetailModal({
  series,
  books,
  totalBooks,
  loading,
  error,
  hasMore,
  onLoadMore,
  onClose,
  csrfToken = null,
}: ComicSeriesDetailModalProps): JSX.Element {
  const [libraryMatches, setLibraryMatches] = useState<readonly LibraryFormatMatch[] | undefined>(
    undefined,
  );

  useEffect(() => {
    let cancelled = false;
    setLibraryMatches(undefined);
    void fetchLibraryItem(series.sourceId, series.id)
      .then((entry) => {
        if (!cancelled && entry?.format === 'comic') {
          setLibraryMatches(entry.item.libraryMatches);
        }
      })
      .catch((err: unknown) => {
        console.warn(
          `[ComicSeriesDetailModal] Failed to load library matches for ${series.sourceId}/${series.id}:`,
          err,
        );
      });
    return () => {
      cancelled = true;
    };
  }, [series.sourceId, series.id]);

  const credits = [series.authors.join(', '), series.publisher ?? '']
    .filter((part) => part.length > 0)
    .join(' · ');
  const actionTarget = comicSeriesActionTarget(series);
  const primaryItem: ComicItem = {
    ...series,
    books: [...books],
    totalBooks,
    ...(libraryMatches !== undefined ? { libraryMatches: [...libraryMatches] } : {}),
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={series.title}
      size="lg"
      closeLabel="Close series details"
    >
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="mx-auto aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-card border border-line bg-card sm:mx-0">
          {series.coverUrl ? (
            <img
              src={series.coverUrl}
              alt={`Cover for ${series.title}`}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-amber/60">
              <BookOpenText className="h-10 w-10" aria-hidden="true" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          {credits ? <p className="text-xs text-amber">{credits}</p> : null}
          {series.genres.length > 0 ? (
            <p className="text-xs text-ink-muted">{series.genres.join(', ')}</p>
          ) : null}
          {series.summary ? (
            <p className="whitespace-pre-line text-xs text-ink-secondary">{series.summary}</p>
          ) : null}
          <p className="font-mono text-micro uppercase tracking-wider text-ink-muted">
            {totalBooks} {totalBooks === 1 ? 'book' : 'books'}
          </p>
          <TitleToolRow target={actionTarget} csrfToken={csrfToken} className="pt-1" />
        </div>
      </div>

      <LibraryFormatsPanel
        primary={{ format: 'comic', sourceId: series.sourceId, item: primaryItem }}
        ctx={{ csrfToken }}
      />

      <div className="mt-5">
        {error ? (
          <div
            role="alert"
            className="mb-3 rounded-ctl border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
          >
            {error}
          </div>
        ) : null}
        {books.length > 0 ? <ComicBookList books={books} series={series} /> : null}
        {!loading && !error && books.length === 0 ? (
          <p className="text-xs text-ink-muted">No books in this series.</p>
        ) : null}
        {loading ? (
          <p className="mt-3 flex items-center gap-2 text-xs text-ink-muted" role="status">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            Loading books…
          </p>
        ) : null}
        {hasMore && !loading ? (
          <div className="mt-3 flex justify-center">
            <button type="button" onClick={onLoadMore} className="tape-deck-btn h-9 px-4 text-xs">
              Load more books
            </button>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
