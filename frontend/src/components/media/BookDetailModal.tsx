import { Layers, User } from 'lucide-react';
import type { BookItem } from '@homelobby/shared';
import { DEFAULT_EBOOK_SOURCE_ID, splitPersonNames, type DetailRef } from '../../detail';
import { BookCoverCard } from './BookCoverCard';
import { BookTitleWindow } from './BookTitleWindow';
import { RelatedRail } from './bookTitle/RelatedRail';

export interface BookDetailModalProps {
  /** The library the item came from (the opening ref's source). */
  readonly sourceId?: string;
  readonly book: BookItem | null;
  readonly onClose: () => void;
  readonly onOpenDetail?: (ref: DetailRef) => void;
  readonly onDownloadClick?: () => void;
  readonly csrfToken?: string | null;
  readonly onAudiobookRequested?: () => void;
  /** Runs after a request made here was cancelled. */
  readonly onRequestCancelled?: () => void;
  readonly seriesTitle?: string;
  readonly seriesBooks?: readonly BookItem[];
  readonly onOpenSeriesBook?: (book: BookItem) => void;
  readonly similarBooks?: readonly BookItem[];
  readonly onOpenSimilarBook?: (book: BookItem) => void;
}

export function sortBooksBySeriesPosition(books: readonly BookItem[]): BookItem[] {
  return [...books].sort((a, b) => {
    const aPos = a.seriesPosition;
    const bPos = b.seriesPosition;
    const aValid = typeof aPos === 'number' && Number.isFinite(aPos);
    const bValid = typeof bPos === 'number' && Number.isFinite(bPos);
    if (aValid && bValid) {
      return aPos - bPos;
    }
    if (aValid) {
      return -1;
    }
    if (bValid) {
      return 1;
    }
    return 0;
  });
}

/** A library ebook's window: `BookTitleWindow` plus the page's series and author rails. */
export function BookDetailModal({
  book,
  sourceId = DEFAULT_EBOOK_SOURCE_ID,
  onClose,
  onOpenDetail,
  onDownloadClick,
  csrfToken = null,
  onAudiobookRequested,
  onRequestCancelled,
  seriesTitle,
  seriesBooks,
  onOpenSeriesBook,
  similarBooks,
  onOpenSimilarBook,
}: BookDetailModalProps): JSX.Element | null {
  if (!book) {
    return null;
  }

  const relatedSeriesBooks = sortBooksBySeriesPosition(
    (seriesBooks ?? []).filter((sibling) => sibling.id !== book.id),
  );
  const seriesIdSet = new Set(relatedSeriesBooks.map((sibling) => sibling.id));
  const relatedSimilarBooks = (similarBooks ?? []).filter(
    (candidate) => candidate.id !== book.id && !seriesIdSet.has(candidate.id),
  );
  const firstAuthor = splitPersonNames(book.authors)[0] ?? '';
  const similarHeading = firstAuthor ? `More by ${firstAuthor}` : 'More by this author';

  const rail = (books: readonly BookItem[], open: ((book: BookItem) => void) | undefined) =>
    books.map((related) => (
      <div key={related.id} className="w-28 shrink-0 sm:w-32">
        <BookCoverCard book={related} showFormats={false} onOpen={(clicked) => open?.(clicked)} />
      </div>
    ));

  return (
    <BookTitleWindow
      key={book.id}
      seed={{ type: 'library', entry: { format: 'ebook', sourceId, item: book } }}
      csrfToken={csrfToken}
      onClose={onClose}
      {...(onOpenDetail ? { onOpenDetail } : {})}
      {...(onDownloadClick ? { onDownloadClick } : {})}
      {...(onAudiobookRequested ? { onRequested: () => onAudiobookRequested() } : {})}
      {...(onRequestCancelled ? { onRequestCancelled } : {})}
      {...(seriesTitle ? { seriesTitle } : {})}
      related={
        <>
          {relatedSeriesBooks.length > 0 && (
            <RelatedRail
              label={seriesTitle ? `More in ${seriesTitle}` : 'More in this series'}
              icon={Layers}
              heading={
                <>
                  More in this series
                  {seriesTitle ? (
                    <span className="ml-1.5 font-normal normal-case tracking-normal text-ink-muted">
                      — {seriesTitle}
                    </span>
                  ) : null}
                </>
              }
            >
              {rail(relatedSeriesBooks, onOpenSeriesBook)}
            </RelatedRail>
          )}
          {relatedSimilarBooks.length > 0 && (
            <RelatedRail label={similarHeading} icon={User} heading={similarHeading}>
              {rail(relatedSimilarBooks, onOpenSimilarBook)}
            </RelatedRail>
          )}
        </>
      }
    />
  );
}
