import { useEffect, useId, useState } from 'react';
import { AlertCircle, ArrowUpRight, Bookmark, Check, Download, Flag, Layers, Loader2, Mail, Send, User, X } from 'lucide-react';
import type { BookItem, LibraryFormatMatch } from '@homelobby/shared';
import { getBookDownloadUrl, postBookRequest } from '../../services';
import { AudiobookIcon } from './AudiobookIcon';
import { BookCover, BookCoverCard } from './BookCoverCard';
import { ReportIssueModal } from './ReportIssueModal';
import { buildBookReport } from '../views/issues/issuesRegistry';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';
import { useFeatureAvailable } from '../../features/FeaturesContext';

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
  readonly onOpenLibraryMatch?: (match: LibraryFormatMatch) => void;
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

function formatDateLabel(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/**
 * Shared Calibre-Web Book Detail Modal (Download, Save, Send to Kindle/Kobo e-Reader with Manage e-Readers shortcut).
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
  onOpenLibraryMatch,
  seriesTitle,
  seriesBooks,
  onOpenSeriesBook,
  similarBooks,
  onOpenSimilarBook,
}: BookDetailModalProps): JSX.Element | null {
  useHistoryLayer(book !== null && book !== undefined, onClose);
  const modalTitleId = useId();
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

  useEffect(() => {
    if (!book || reportIssueOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [book, reportIssueOpen, onClose]);

  if (!book) {
    return null;
  }

  const hasSendableFormats = book.formats.length > 0;
  const resolvedHasAudiobook = book.hasAudiobook ?? hasAudiobook;
  const audiobookMatch = book.libraryMatches?.find((m) => m.format === 'audiobook');
  const resolvedAudiobookLookupPending =
    book.hasAudiobook === undefined ? audiobookLookupPending : false;
  const canSend = smtpConfigured && hasSendableFormats && ereaderCount > 0 && onSendToEreader;
  const showManageEreaders =
    smtpConfigured && hasSendableFormats && ereaderCount === 0 && onOpenAccount;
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={modalTitleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-0 sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="m-0 flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-[4px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h3
            id={modalTitleId}
            className="truncate text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]"
          >
            {book.title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close book details"
            className="tape-deck-btn h-8 shrink-0 px-2 text-xs"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body-scroll flex-1 min-h-0 overflow-y-auto p-5">
          <div className="flex flex-col gap-5 sm:flex-row">
            <div className="mx-auto aspect-[2/3] w-40 shrink-0 overflow-hidden rounded-[4px] border border-line bg-[var(--bg-card)] sm:mx-0">
              <BookCover bookId={book.id} title={book.title} hasCover={book.hasCover} />
            </div>

            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <h4 className="text-base font-semibold text-[var(--text-primary)]">
                  {book.title}
                </h4>
                {book.authors.length > 0 && (
                  <p className="mt-0.5 text-xs text-amber">{book.authors.join(', ')}</p>
                )}
                {book.published && (
                  <p className="mt-0.5 text-micro text-[var(--text-muted)]">
                    Published {formatDateLabel(book.published)}
                  </p>
                )}
              </div>

              {book.categories.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {book.categories.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-card)] px-2 py-0.5 text-micro uppercase tracking-wider text-[var(--text-secondary)]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {book.summary ? (
                <p className="whitespace-pre-line text-xs leading-relaxed text-[var(--text-secondary)]">
                  {book.summary}
                </p>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">No description available.</p>
              )}

              {audiobookError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{audiobookError}</span>
                </div>
              )}
            </div>
          </div>

          {relatedSeriesBooks.length > 0 && (
            <section
              aria-label={seriesTitle ? `More in ${seriesTitle}` : 'More in this series'}
              className="mt-5 border-t border-[var(--border-subtle)] pt-4"
            >
              <div className="mb-3 flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5 shrink-0 text-amber" aria-hidden="true" />
                <h4 className="truncate text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  More in this series
                  {seriesTitle ? (
                    <span className="ml-1.5 font-normal normal-case tracking-normal text-[var(--text-muted)]">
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
              className="mt-5 border-t border-[var(--border-subtle)] pt-4"
            >
              <div className="mb-3 flex items-center gap-1.5">
                <User className="h-3.5 w-3.5 shrink-0 text-amber" aria-hidden="true" />
                <h4 className="truncate text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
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
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            {onToggleBookmark && (
              <button
                type="button"
                disabled={togglingBookmark}
                data-active={saved}
                onClick={() => onToggleBookmark(book)}
                className="tape-deck-btn h-9 px-3 text-xs"
              >
                {saved && <span className="tape-deck-indicator" aria-hidden="true" />}
                <Bookmark
                  className={`h-3.5 w-3.5 ${saved ? 'fill-amber text-amber' : ''}`}
                  aria-hidden="true"
                />
                <span>{saved ? 'Saved' : 'Save Book'}</span>
              </button>
            )}
            {csrfToken && issuesAvailable && (
              <button
                type="button"
                onClick={() => setReportIssueOpen((prev) => !prev)}
                className="tape-deck-btn h-9 px-3 text-xs text-[var(--text-secondary)] hover:text-amber"
              >
                <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Report Issue</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {resolvedHasAudiobook ? (
              audiobookMatch && onOpenLibraryMatch ? (
                <button
                  type="button"
                  aria-label="Open in Audiobook Library"
                  onClick={() => onOpenLibraryMatch(audiobookMatch)}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[3px] border border-status-success/40 bg-status-success/10 px-3 text-xs font-semibold uppercase tracking-wider text-status-success hover:bg-status-success/20"
                >
                  <AudiobookIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>In Audiobook Library</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <span className="inline-flex h-9 items-center gap-1.5 rounded-[3px] border border-status-success/40 bg-status-success/10 px-3 text-xs font-semibold uppercase tracking-wider text-status-success">
                  <AudiobookIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>In Audiobook Library</span>
                </span>
              )
            ) : csrfToken && !resolvedAudiobookLookupPending ? (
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
                <span>{audiobookRequested ? 'Audiobook Requested' : 'Request Audiobook'}</span>
              </button>
            ) : null}
            {canSend && (
              <button
                type="button"
                disabled={sending}
                onClick={() => onSendToEreader(book)}
                className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{sending ? 'Sending...' : 'Send to e-Reader'}</span>
              </button>
            )}
            {showManageEreaders && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAccount();
                }}
                className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
              >
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Manage e-Readers</span>
              </button>
            )}
            {book.formats.length > 0 ? (
              book.formats.map((fmt) => (
                <a
                  key={fmt.format}
                  href={getBookDownloadUrl(book.id, fmt.format, {
                    title: book.title,
                    authors: book.authors,
                  })}
                  download
                  onClick={onDownloadClick}
                  className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{fmt.format.toUpperCase()}</span>
                </a>
              ))
            ) : (
              <span className="text-micro uppercase tracking-wider text-[var(--text-muted)]">
                No downloadable formats
              </span>
            )}
          </div>
        </div>
      </div>
      <ReportIssueModal
        open={reportIssueOpen && issuesAvailable}
        descriptor={buildBookReport('book', String(book.id), book.title, book.authors[0])}
        csrfToken={csrfToken}
        onClose={() => setReportIssueOpen(false)}
      />
    </div>
  );
}
