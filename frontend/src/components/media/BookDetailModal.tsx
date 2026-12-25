import { useEffect, useState } from 'react';
import { AlertCircle, Check, Flag, Layers, Loader2, User } from 'lucide-react';
import type { BookItem } from '@homelobby/shared';
import { postBookRequest } from '../../services';
import { AudiobookIcon } from './AudiobookIcon';
import { Modal } from '../ui';
import { BookCover, BookCoverCard } from './BookCoverCard';
import { LibraryFormatsPanel, type LibraryFormatContext } from './libraryFormats';
import { ReportIssueModal } from './ReportIssueModal';
import { buildBookReport } from '../views/issues/issuesRegistry';
import { useFeatureAvailable } from '../../features/FeaturesContext';
import { formatDateLabel } from '../../lib';

export interface BookDetailModalProps {
  readonly book: BookItem | null;
  readonly onClose: () => void;
  readonly saved?: boolean;
  readonly togglingBookmark?: boolean;
  readonly onToggleBookmark?: (book: BookItem) => void;
  readonly smtpConfigured?: boolean;
  readonly ereaderCount?: number;
  readonly sending?: boolean;
  readonly onSendToEreader?: (book: BookItem) => void;
  readonly onOpenAccount?: () => void;
  readonly onDownloadClick?: () => void;
  readonly csrfToken?: string | null;
  readonly hasAudiobook?: boolean;
  /** True while the cross-format lookup is unresolved; hides the request button. */
  readonly audiobookLookupPending?: boolean;
  readonly onAudiobookRequested?: () => void;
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
 * Shared Calibre-Web Book Detail Modal (one Formats panel with Download, Save, Send to Kindle/Kobo e-Reader and the Manage e-Readers shortcut).
 */
export function BookDetailModal({
  book,
  onClose,
  saved = false,
  togglingBookmark = false,
  onToggleBookmark,
  smtpConfigured = false,
  ereaderCount = 0,
  sending = false,
  onSendToEreader,
  onOpenAccount,
  onDownloadClick,
  csrfToken = null,
  hasAudiobook = false,
  audiobookLookupPending = false,
  onAudiobookRequested,
  seriesTitle,
  seriesBooks,
  onOpenSeriesBook,
  similarBooks,
  onOpenSimilarBook,
}: BookDetailModalProps): JSX.Element | null {
  const issuesAvailable = useFeatureAvailable('issues');
  const [requestingAudiobook, setRequestingAudiobook] = useState<boolean>(false);
  const [audiobookRequested, setAudiobookRequested] = useState<boolean>(false);
  const [audiobookError, setAudiobookError] = useState<string | null>(null);
  const [reportIssueOpen, setReportIssueOpen] = useState<boolean>(false);

  useEffect(() => {
    setRequestingAudiobook(false);
    setAudiobookRequested(false);
    setAudiobookError(null);
    setReportIssueOpen(false);
  }, [book?.id]);

  if (!book) {
    return null;
  }

  const resolvedHasAudiobook = book.hasAudiobook ?? hasAudiobook;
  const resolvedAudiobookLookupPending =
    book.hasAudiobook === undefined ? audiobookLookupPending : false;
  const formatsCtx: LibraryFormatContext = {
    csrfToken,
    onSendToEreader,
    sending,
    smtpConfigured,
    ereaderCount,
    onOpenAccount: onOpenAccount
      ? () => {
          onClose();
          onOpenAccount();
        }
      : undefined,
    onDownloadClick,
    save: onToggleBookmark
      ? { saved, disabled: togglingBookmark, onToggle: () => onToggleBookmark(book) }
      : undefined,
  };
  const requestAudiobookButton =
    !resolvedHasAudiobook && csrfToken && !resolvedAudiobookLookupPending ? (
      <button
        type="button"
        disabled={requestingAudiobook || audiobookRequested}
        onClick={() => void handleRequestAudiobook()}
        className="tape-deck-btn h-9 px-3.5 text-xs text-amber disabled:opacity-50"
      >
        {requestingAudiobook ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : audiobookRequested ? (
          <Check className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
        ) : (
          <AudiobookIcon className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{audiobookRequested ? 'Audiobook requested' : 'Request audiobook'}</span>
      </button>
    ) : null;

  const relatedSeriesBooks = sortBooksBySeriesPosition(
    (seriesBooks ?? []).filter((sibling) => sibling.id !== book.id),
  );
  const seriesIdSet = new Set(relatedSeriesBooks.map((sibling) => sibling.id));
  const relatedSimilarBooks = (similarBooks ?? []).filter(
    (candidate) => candidate.id !== book.id && !seriesIdSet.has(candidate.id),
  );
  const firstAuthor = book.authors[0]?.trim() ?? '';
  const similarHeading = firstAuthor ? `More by ${firstAuthor}` : 'More by this author';

  const handleRequestAudiobook = async (): Promise<void> => {
    if (!csrfToken || requestingAudiobook || audiobookRequested) {
      return;
    }
    setRequestingAudiobook(true);
    setAudiobookError(null);
    try {
      await postBookRequest(
        {
          kind: 'audiobook',
          externalId: null,
          title: book.title,
          authors: book.authors,
          publishYear: parsePublishYear(book.published),
          isbn: null,
          coverUrl: null,
          provider: null,
          seriesName: null,
          seriesPosition: null,
          sourceUrl: null,
          note: '',
        },
        csrfToken,
      );
      setAudiobookRequested(true);
      onAudiobookRequested?.();
    } catch (err: unknown) {
      setAudiobookError(
        err instanceof Error ? err.message : 'Unable to submit audiobook request.',
      );
    } finally {
      setRequestingAudiobook(false);
    }
  };

  const footer = (
    <>
        {csrfToken && issuesAvailable && (
          <div className="flex w-full flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setReportIssueOpen((prev) => !prev)}
              className="tape-deck-btn h-9 px-3 text-xs text-ink-secondary hover:text-amber"
            >
              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Report issue</span>
            </button>
          </div>
        )}
    </>
  );

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={book.title}
        size="lg"
        closeLabel="Close book details"
        footer={csrfToken && issuesAvailable ? footer : undefined}
      >
          <div className="flex flex-col gap-5 sm:flex-row">
            <div className="mx-auto aspect-[2/3] w-40 shrink-0 overflow-hidden rounded-card border border-line bg-card sm:mx-0">
              <BookCover bookId={book.id} title={book.title} hasCover={book.hasCover} />
            </div>

            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <h4 className="text-base font-semibold text-ink">
                  {book.title}
                </h4>
                {book.authors.length > 0 && (
                  <p className="mt-0.5 text-xs text-amber">{book.authors.join(', ')}</p>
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

              {book.summary ? (
                <p className="whitespace-pre-line text-xs leading-relaxed text-ink-secondary">
                  {book.summary}
                </p>
              ) : (
                <p className="text-xs text-ink-muted">No description available.</p>
              )}

              {audiobookError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{audiobookError}</span>
                </div>
              )}
            </div>
          </div>

          <LibraryFormatsPanel
            primary={{ format: 'ebook', sourceId: 'calibre-web', item: book }}
            ctx={formatsCtx}
            requestSlot={requestAudiobookButton}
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
      <ReportIssueModal
        open={reportIssueOpen && issuesAvailable}
        descriptor={buildBookReport('book', String(book.id), book.title, book.authors[0])}
        csrfToken={csrfToken}
        onClose={() => setReportIssueOpen(false)}
      />
    </>
  );
}
