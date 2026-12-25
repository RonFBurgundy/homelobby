import { Bookmark, BookOpenText, Download, Loader2 } from 'lucide-react';
import type { ComicBook, ComicSeries } from '@homelobby/shared';
import { safeHref } from '../../../lib';
import { ArtCard, ListRow, Modal, StatusChip, ToolButton } from '../../ui';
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
  readonly priority?: boolean;
}

export function ComicSeriesCard({
  series,
  onOpen,
  saved = false,
  onToggleSaved,
  saveDisabled = false,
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
      {series.map((entry, index) => {
        const key = comicSavedId(entry);
        return (
          <ComicSeriesCard
            key={key}
            series={entry}
            onOpen={onOpen}
            saved={savedIds?.has(key) ?? false}
            onToggleSaved={onToggleSaved}
            saveDisabled={saveDisabled}
            priority={index < 6}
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
            tools={(() => {
              const downloadHref = safeHref(book.downloadUrl);
              return downloadHref ? (
                <a
                  href={downloadHref}
                  download
                  aria-label={`Download ${book.title}`}
                  className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-xs text-amber"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download</span>
                </a>
              ) : (
                <span className="text-xs text-ink-muted">Unavailable</span>
              );
            })()}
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
  const credits = [series.authors.join(', '), series.publisher ?? '']
    .filter((part) => part.length > 0)
    .join(' · ');

  return (
    <Modal open onClose={onClose} title={series.title} size="lg" closeLabel="Close series details">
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
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <p className="font-mono text-micro uppercase tracking-wider text-ink-muted">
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
            className="mb-3 rounded-ctl border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
          >
            {error}
          </div>
        ) : null}
        {books.length > 0 ? <ComicBookList books={books} /> : null}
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
