import { useEffect, useId } from 'react';
import { Bookmark, BookOpenText, Download, Loader2, X } from 'lucide-react';
import type { ComicBook, ComicSeries } from '@homelobby/shared';
import { useHistoryLayer } from '../../../hooks/useHistoryLayer';
import { ArtCard, ListRow, StatusChip, ToolButton } from '../../ui';
import { comicBookFacts, comicBookNumberLabel } from './comicFormat';

/** Saved-item key for a comic series (`<sourceId>:<seriesId>`). */
export function comicSavedId(series: Pick<ComicSeries, 'sourceId' | 'id'>): string {
  return `${series.sourceId}:${series.id}`;
}

export interface ComicSeriesCardProps {
  readonly series: ComicSeries;
  readonly onOpen: (series: ComicSeries) => void;
  readonly saved?: boolean;
  readonly onToggleSaved?: (series: ComicSeries) => void;
  readonly saveDisabled?: boolean;
}

export function ComicSeriesCard({
  series,
  onOpen,
  saved = false,
  onToggleSaved,
  saveDisabled = false,
}: ComicSeriesCardProps): JSX.Element {
  return (
    <ArtCard
      aspect="book"
      imageUrl={series.coverUrl}
      imageAlt={`Cover for ${series.title}`}
      placeholderIcon={<BookOpenText className="h-10 w-10 text-amber/60" aria-hidden="true" />}
      title={series.title}
      subtitle={series.authors[0] ?? series.publisher ?? 'Unknown creator'}
      tag={<StatusChip tone="neutral" label="COMIC" />}
      meta={
        series.bookCount > 0 ? (
          <p className="font-mono text-amber">
            {series.bookCount} {series.bookCount === 1 ? 'book' : 'books'}
          </p>
        ) : undefined
      }
      onOpen={() => onOpen(series)}
      tools={
        onToggleSaved ? (
          <ToolButton
            icon={<Bookmark className={saved ? 'fill-current text-amber' : undefined} />}
            label={saved ? 'Saved' : 'Save'}
            ariaLabel={saved ? 'Remove from saved' : 'Save comic'}
            ariaPressed={saved}
            variant={saved ? 'accent' : 'default'}
            disabled={saveDisabled}
            onClick={() => onToggleSaved(series)}
          />
        ) : undefined
      }
    />
  );
}

export interface ComicSeriesGridProps {
  readonly series: readonly ComicSeries[];
  readonly gridClass: string;
  readonly onOpen: (series: ComicSeries) => void;
  readonly savedIds?: ReadonlySet<string>;
  readonly onToggleSaved?: (series: ComicSeries) => void;
  readonly saveDisabled?: boolean;
}

export function ComicSeriesGrid({
  series,
  gridClass,
  onOpen,
  savedIds,
  onToggleSaved,
  saveDisabled = false,
}: ComicSeriesGridProps): JSX.Element {
  return (
    <div className={gridClass}>
      {series.map((entry) => {
        const key = comicSavedId(entry);
        return (
          <ComicSeriesCard
            key={key}
            series={entry}
            onOpen={onOpen}
            saved={savedIds?.has(key) ?? false}
            onToggleSaved={onToggleSaved}
            saveDisabled={saveDisabled}
          />
        );
      })}
    </div>
  );
}

export interface ComicBookListProps {
  readonly books: readonly ComicBook[];
}

/** Reading-order book rows; titles are text nodes only, downloads go through HomeLobby routes. */
export function ComicBookList({ books }: ComicBookListProps): JSX.Element {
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
            tools={
              <a
                href={book.downloadUrl}
                download
                aria-label={`Download ${book.title}`}
                className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-xs text-amber"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download</span>
              </a>
            }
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
  readonly saved?: boolean;
  readonly onToggleSaved?: () => void;
  readonly saveDisabled?: boolean;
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
  saved = false,
  onToggleSaved,
  saveDisabled = false,
}: ComicSeriesDetailModalProps): JSX.Element {
  useHistoryLayer(true, onClose);
  const titleId = useId();

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const credits = [series.authors.join(', '), series.publisher ?? '']
    .filter((part) => part.length > 0)
    .join(' · ');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-0 sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="m-0 flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-[4px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h3
            id={titleId}
            className="truncate text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]"
          >
            {series.title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close series details"
            className="tape-deck-btn h-8 shrink-0 px-2 text-xs"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body-scroll min-h-0 flex-1 overflow-y-auto p-5">
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="mx-auto aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-[4px] border border-line bg-[var(--bg-card)] sm:mx-0">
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
                <p className="text-xs text-[var(--text-muted)]">{series.genres.join(', ')}</p>
              ) : null}
              {series.summary ? (
                <p className="whitespace-pre-line text-xs text-[var(--text-secondary)]">{series.summary}</p>
              ) : null}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <p className="font-mono text-micro uppercase tracking-wider text-[var(--text-muted)]">
                  {totalBooks} {totalBooks === 1 ? 'book' : 'books'}
                </p>
                {onToggleSaved ? (
                  <ToolButton
                    icon={<Bookmark className={saved ? 'fill-current text-amber' : undefined} />}
                    label={saved ? 'Saved' : 'Save'}
                    ariaLabel={saved ? 'Remove from saved' : 'Save comic'}
                    ariaPressed={saved}
                    variant={saved ? 'accent' : 'default'}
                    disabled={saveDisabled}
                    onClick={onToggleSaved}
                  />
                ) : null}
              </div>
            </div>
          </div>

          <div className="mt-5">
            {error ? (
              <div
                role="alert"
                className="mb-3 rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
              >
                {error}
              </div>
            ) : null}
            {books.length > 0 ? <ComicBookList books={books} /> : null}
            {!loading && !error && books.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No books in this series.</p>
            ) : null}
            {loading ? (
              <p className="mt-3 flex items-center gap-2 text-xs text-[var(--text-muted)]" role="status">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Loading books...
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
        </div>
      </div>
    </div>
  );
}
