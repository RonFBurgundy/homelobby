import { Fragment, useEffect, useState } from 'react';
import { Layers, User } from 'lucide-react';
import type { BookItem } from '@homelobby/shared';
import { ApiError, postBookRequest } from '../../services';
import { useRequestCancel, type CancelableRequest } from '../../actions';
import { Modal, useToast } from '../ui';
import { BookCover, BookCoverCard } from './BookCoverCard';
import { LibraryFormatsPanel, type LibraryFormatContext } from './libraryFormats';
import { TitleToolRow, bookActionTarget, useOpenTitleDetail } from '../../actions';
import { personRef, splitPersonNames, type DetailRef } from '../../detail';
import { formatDateLabel } from '../../lib';
import { cleanDescription } from './descriptionText';

export interface BookDetailModalProps {
  readonly book: BookItem | null;
  readonly onClose: () => void;
  readonly onOpenDetail?: (ref: DetailRef) => void;
  readonly onDownloadClick?: () => void;
  readonly csrfToken?: string | null;
  readonly hasAudiobook?: boolean;
  /** True while the cross-format lookup is unresolved; hides the request button. */
  readonly audiobookLookupPending?: boolean;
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

function parsePublishYear(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }
  const match = /\b(1[0-9]{3}|2[0-9]{3})\b/.exec(value);
  if (match && match[1]) {
    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const numeric = Number.parseInt(value.trim(), 10);
  return Number.isFinite(numeric) && numeric >= 1000 && numeric <= 9999 ? numeric : null;
}

/**
 * Shared Book Detail Modal backed by the shared title-actions system (`TitleToolRow`
 * and `LibraryFormatsPanel`).
 */
export function BookDetailModal({
  book,
  onClose,
  onOpenDetail,
  onDownloadClick,
  csrfToken = null,
  hasAudiobook = false,
  audiobookLookupPending = false,
  onAudiobookRequested,
  onRequestCancelled,
  seriesTitle,
  seriesBooks,
  onOpenSeriesBook,
  similarBooks,
  onOpenSimilarBook,
}: BookDetailModalProps): JSX.Element | null {
  const toast = useToast();
  const contextOpenDetail = useOpenTitleDetail();
  const openDetail = onOpenDetail ?? contextOpenDetail;
  const [requestingAudiobook, setRequestingAudiobook] = useState<boolean>(false);
  const [submitted, setSubmitted] = useState<CancelableRequest | null>(null);
  const { controlFor, reset: resetCancelled } = useRequestCancel(csrfToken);
  const [audiobookRequested, setAudiobookRequested] = useState<boolean>(false);

  useEffect(() => {
    setRequestingAudiobook(false);
    setAudiobookRequested(false);
    setSubmitted(null);
    resetCancelled();
  }, [book?.id, resetCancelled]);

  if (!book) {
    return null;
  }

  const resolvedHasAudiobook = book.hasAudiobook ?? hasAudiobook;
  const resolvedAudiobookLookupPending =
    book.hasAudiobook === undefined ? audiobookLookupPending : false;
  const formatsCtx: LibraryFormatContext = {
    csrfToken,
    onOpenAccount: onClose,
    onDownloadClick,
  };

  const relatedSeriesBooks = sortBooksBySeriesPosition(
    (seriesBooks ?? []).filter((sibling) => sibling.id !== book.id),
  );
  const seriesIdSet = new Set(relatedSeriesBooks.map((sibling) => sibling.id));
  const relatedSimilarBooks = (similarBooks ?? []).filter(
    (candidate) => candidate.id !== book.id && !seriesIdSet.has(candidate.id),
  );
  const authors = splitPersonNames(book.authors);
  const firstAuthor = authors[0] ?? '';
  const similarHeading = firstAuthor ? `More by ${firstAuthor}` : 'More by this author';

  const handleRequestAudiobook = async (): Promise<boolean> => {
    if (!csrfToken || requestingAudiobook || audiobookRequested) {
      return false;
    }
    setRequestingAudiobook(true);
    try {
      const record = await postBookRequest(
        {
          kind: 'audiobook',
          externalId: null,
          title: book.title,
          authors: book.authors,
          publishYear: parsePublishYear(book.published),
          isbn: null,
          coverUrl: null,
          provider: null,
          seriesName: seriesTitle ?? null,
          seriesPosition: book.seriesPosition ?? null,
          sourceUrl: null,
          note: '',
        },
        csrfToken,
      );
      setAudiobookRequested(true);
      setSubmitted({
        id: `book:${record.id}`,
        sourceId: 'books',
        canCancel: record.canCancel,
        cancelRemovesRecordOnly: record.cancelRemovesRecordOnly,
      });
      toast.success('Audiobook request submitted.');
      onAudiobookRequested?.();
      return true;
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_requested') {
        setAudiobookRequested(true);
      }
      toast.error(
        err instanceof Error ? err.message : 'Unable to submit audiobook request.',
      );
      return false;
    } finally {
      setRequestingAudiobook(false);
    }
  };

  const cancelControl = controlFor(submitted, {
    onCancelled: () => {
      setAudiobookRequested(false);
      setSubmitted(null);
      onRequestCancelled?.();
    },
  });

  const actionTarget = bookActionTarget(book, {
    ...(cancelControl !== null ? { cancelControls: [cancelControl] } : {}),
    hasAudiobook: resolvedHasAudiobook,
    audiobookLookupPending: resolvedAudiobookLookupPending,
    requestingAudiobook,
    audiobookRequested,
    onRequestAudiobook: csrfToken ? handleRequestAudiobook : undefined,
    onAudiobookRequested,
    onDownloadClick,
    seriesName: seriesTitle ?? book.seriesName ?? null,
    ...(onOpenDetail
      ? {
          onOpenAuthor: (author: string) =>
            onOpenDetail(personRef('book-authors', encodeURIComponent(author))),
        }
      : {}),
    onBeforeNavigate: onClose,
  });

  const description = cleanDescription(book.summary, book.title);

  return (
    <Modal
      open
      onClose={onClose}
      title={book.title}
      size="lg"
      closeLabel="Close book details"
    >
      <div className="flex flex-col gap-5 sm:flex-row">
        <div className="mx-auto aspect-[2/3] w-40 shrink-0 overflow-hidden rounded-card border border-line bg-card sm:mx-0">
          <BookCover bookId={book.id} title={book.title} hasCover={book.hasCover} size="full" priority />
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h4 className="text-base font-semibold text-ink">
              {book.title}
            </h4>
            {authors.length > 0 && (
              <p className="mt-0.5 text-xs text-amber">
                {authors.map((author, idx) => (
                  <Fragment key={`${author}-${idx}`}>
                    {idx > 0 && ', '}
                    <button
                      type="button"
                      aria-label={`Open ${author}`}
                      onClick={() =>
                        openDetail?.(personRef('book-authors', encodeURIComponent(author)))
                      }
                      className="text-left text-xs text-amber underline decoration-amber/40 underline-offset-2 transition-colors hover:text-ink hover:decoration-amber focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
                    >
                      {author}
                    </button>
                  </Fragment>
                ))}
              </p>
            )}
            {book.published && (
              <p className="mt-0.5 text-micro text-ink-muted">
                Published {formatDateLabel(book.published)}
              </p>
            )}
          </div>

          {book.categories.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {book.categories.map((tag) => (
                <span
                  key={tag}
                  className="rounded-ctl border border-line bg-card px-2 py-0.5 text-micro uppercase tracking-wider text-ink-secondary"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}

          <TitleToolRow target={actionTarget} csrfToken={csrfToken} />

          {description ? (
            <p className="whitespace-pre-line text-xs leading-relaxed text-ink-secondary">
              {description}
            </p>
          ) : (
            <p className="text-xs text-ink-muted">No description available.</p>
          )}
        </div>
      </div>

      <LibraryFormatsPanel
        primary={{ format: 'ebook', sourceId: 'calibre-web', item: book }}
        ctx={formatsCtx}
      />

      {relatedSeriesBooks.length > 0 && (
        <section
          aria-label={seriesTitle ? `More in ${seriesTitle}` : 'More in this series'}
          className="mt-5 border-t border-line-subtle pt-4"
        >
          <div className="mb-3 flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 shrink-0 text-amber" aria-hidden="true" />
            <h4 className="truncate text-xs font-semibold uppercase tracking-wider text-ink-secondary">
              More in this series
              {seriesTitle ? (
                <span className="ml-1.5 font-normal normal-case tracking-normal text-ink-muted">
                  — {seriesTitle}
                </span>
              ) : null}
            </h4>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {relatedSeriesBooks.map((sibling) => (
              <div key={sibling.id} className="w-28 shrink-0 sm:w-32">
                <BookCoverCard
                  book={sibling}
                  showFormats={false}
                  onOpen={(clicked) => onOpenSeriesBook?.(clicked)}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {relatedSimilarBooks.length > 0 && (
        <section
          aria-label={similarHeading}
          className="mt-5 border-t border-line-subtle pt-4"
        >
          <div className="mb-3 flex items-center gap-1.5">
            <User className="h-3.5 w-3.5 shrink-0 text-amber" aria-hidden="true" />
            <h4 className="truncate text-xs font-semibold uppercase tracking-wider text-ink-secondary">
              {similarHeading}
            </h4>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {relatedSimilarBooks.map((similar) => (
              <div key={similar.id} className="w-28 shrink-0 sm:w-32">
                <BookCoverCard
                  book={similar}
                  showFormats={false}
                  onOpen={(clicked) => onOpenSimilarBook?.(clicked)}
                />
              </div>
            ))}
          </div>
        </section>
      )}
    </Modal>
  );
}
