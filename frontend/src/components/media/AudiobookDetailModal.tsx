import { useEffect, useId, useState } from 'react';
import { AlertCircle, ArrowUpRight, Bookmark, BookOpen, Check, Clock, Download, Flag, Layers, Loader2, User, X } from 'lucide-react';
import type { AudiobookItem, LibraryFormatMatch } from '@homelobby/shared';
import { postBookRequest } from '../../services';
import { AudiobookCover, AudiobookCoverCard, formatAudiobookDuration } from './AudiobookCoverCard';
import { AudiobookIcon } from './AudiobookIcon';
import { ReportIssueModal } from './ReportIssueModal';
import { buildBookReport } from '../views/issues/issuesRegistry';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';
import { useFeatureAvailable } from '../../features/FeaturesContext';

export interface AudiobookDetailModalProps {
  readonly item: AudiobookItem | null;
  readonly onClose: () => void;
  readonly csrfToken?: string | null;
  readonly hasEbook?: boolean;
  /** True while the cross-format lookup is unresolved; hides the request button. */
  readonly ebookLookupPending?: boolean;
  readonly onEbookRequested?: () => void;
  readonly onOpenLibraryMatch?: (match: LibraryFormatMatch) => void;
  readonly saved?: boolean;
  readonly onToggleSaved?: () => void;
  readonly saveDisabled?: boolean;
  readonly seriesTitle?: string;
  readonly seriesItems?: readonly AudiobookItem[];
  readonly onOpenSeriesItem?: (item: AudiobookItem) => void;
  readonly similarItems?: readonly AudiobookItem[];
  readonly onOpenSimilarItem?: (item: AudiobookItem) => void;
}

export function parseAudiobookSeriesPosition(seriesName: string | null | undefined): number | null {
  if (!seriesName) {
    return null;
  }
  const match = /#(\d+(?:\.\d+)?)\s*$/.exec(seriesName.trim());
  if (!match?.[1]) {
    return null;
  }
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

export function sortAudiobooksBySeriesPosition(
  items: readonly AudiobookItem[],
): AudiobookItem[] {
  return [...items].sort((a, b) => {
    const aPos = parseAudiobookSeriesPosition(a.seriesName);
    const bPos = parseAudiobookSeriesPosition(b.seriesName);
    if (aPos !== null && bPos !== null) {
      return aPos - bPos;
    }
    if (aPos !== null) {
      return -1;
    }
    if (bPos !== null) {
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

export function createEscapeKeyHandler(
  onClose: () => void,
): (event: Pick<KeyboardEvent, 'key'>) => void {
  return (event) => {
    if (event.key === 'Escape') {
      onClose();
    }
  };
}

/**
 * Shared Audiobookshelf Audiobook Detail Modal (metadata, chapters, duration, and authenticated file download).
 */
export function AudiobookDetailModal({
  item,
  onClose,
  csrfToken = null,
  hasEbook = false,
  ebookLookupPending = false,
  onEbookRequested,
  onOpenLibraryMatch,
  saved = false,
  onToggleSaved,
  saveDisabled = false,
  seriesTitle,
  seriesItems,
  onOpenSeriesItem,
  similarItems,
  onOpenSimilarItem,
}: AudiobookDetailModalProps): JSX.Element | null {
  useHistoryLayer(item !== null && item !== undefined, onClose);
  const modalTitleId = useId();
  const issuesAvailable = useFeatureAvailable('issues');
  const [requestingEbook, setRequestingEbook] = useState<boolean>(false);
  const [ebookRequested, setEbookRequested] = useState<boolean>(false);
  const [ebookError, setEbookError] = useState<string | null>(null);
  const [reportIssueOpen, setReportIssueOpen] = useState<boolean>(false);

  useEffect(() => {
    setRequestingEbook(false);
    setEbookRequested(false);
    setEbookError(null);
    setReportIssueOpen(false);
  }, [item?.id]);

  useEffect(() => {
    if (!item || reportIssueOpen) {
      return;
    }
    const handleKeyDown = createEscapeKeyHandler(onClose);
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [item, reportIssueOpen, onClose]);

  if (!item) {
    return null;
  }

  const durationLabel = formatAudiobookDuration(item.durationSeconds);
  const resolvedHasEbook = item.hasEbook ?? hasEbook;
  const ebookMatch = item.libraryMatches?.find((m) => m.format === 'ebook');
  const resolvedEbookLookupPending = item.hasEbook === undefined ? ebookLookupPending : false;
  const relatedSeriesItems = sortAudiobooksBySeriesPosition(
    (seriesItems ?? []).filter((sibling) => sibling.id !== item.id),
  );
  const seriesIdSet = new Set(relatedSeriesItems.map((sibling) => sibling.id));
  const relatedSimilarItems = (similarItems ?? []).filter(
    (candidate) => candidate.id !== item.id && !seriesIdSet.has(candidate.id),
  );
  const firstAuthor = item.authors[0]?.trim() ?? '';
  const similarHeading = firstAuthor ? `More by ${firstAuthor}` : 'More by this author';

  const handleRequestEbook = async (): Promise<void> => {
    if (!csrfToken || requestingEbook || ebookRequested) {
      return;
    }
    setRequestingEbook(true);
    setEbookError(null);
    try {
      await postBookRequest(
        {
          kind: 'ebook',
          externalId: null,
          title: item.title,
          authors: item.authors,
          publishYear: parsePublishYear(item.publishedYear),
          isbn: null,
          coverUrl: null,
          provider: null,
          seriesName: item.seriesName,
          seriesPosition: null,
          sourceUrl: null,
          note: '',
        },
        csrfToken,
      );
      setEbookRequested(true);
      onEbookRequested?.();
    } catch (err: unknown) {
      setEbookError(err instanceof Error ? err.message : 'Unable to submit ebook request.');
    } finally {
      setRequestingEbook(false);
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
            {item.title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audiobook details"
            className="tape-deck-btn h-8 shrink-0 px-2 text-xs"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body-scroll flex-1 min-h-0 overflow-y-auto p-5">
          <div className="flex flex-col gap-5 sm:flex-row">
            <div className="mx-auto aspect-square w-40 shrink-0 overflow-hidden rounded-[4px] border border-line bg-[var(--bg-card)] sm:mx-0">
              <AudiobookCover coverUrl={item.coverUrl} title={item.title} />
            </div>

            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-[3px] border border-status-success/40 bg-status-success/10 px-1.5 py-0.5 font-mono text-micro uppercase tracking-wider text-status-success">
                    AUDIOBOOK
                  </span>
                  {item.seriesName && (
                    <span className="inline-flex items-center gap-1 rounded-[3px] border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro text-amber">
                      <Layers className="h-3 w-3" aria-hidden="true" />
                      <span>{item.seriesName}</span>
                    </span>
                  )}
                </div>

                <h4 className="mt-2 text-base font-semibold text-[var(--text-primary)]">
                  {item.title}
                </h4>
                {item.subtitle && (
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{item.subtitle}</p>
                )}
                {item.authors.length > 0 && (
                  <p className="mt-1 text-xs text-amber">{item.authors.join(', ')}</p>
                )}
                {item.narrators.length > 0 && (
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <AudiobookIcon className="h-3 w-3 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                    <span>Narrated by {item.narrators.join(', ')}</span>
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-micro text-[var(--text-muted)]">
                {durationLabel && (
                  <span className="inline-flex items-center gap-1 font-mono text-[var(--text-secondary)]">
                    <Clock className="h-3 w-3 text-amber" aria-hidden="true" />
                    <span>{durationLabel}</span>
                  </span>
                )}
                {item.numChapters !== null && item.numChapters > 0 && (
                  <span className="inline-flex items-center gap-1 font-mono text-[var(--text-secondary)]">
                    <BookOpen className="h-3 w-3 text-amber" aria-hidden="true" />
                    <span>
                      {item.numChapters} {item.numChapters === 1 ? 'chapter' : 'chapters'}
                    </span>
                  </span>
                )}
                {item.publishedYear && <span>Published {item.publishedYear}</span>}
              </div>

              {item.genres.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {item.genres.map((genre) => (
                    <span
                      key={genre}
                      className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-card)] px-2 py-0.5 text-micro uppercase tracking-wider text-[var(--text-secondary)]"
                    >
                      {genre}
                    </span>
                  ))}
                </div>
              )}

              {item.description ? (
                <p className="whitespace-pre-line text-xs leading-relaxed text-[var(--text-secondary)]">
                  {item.description}
                </p>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">No description available.</p>
              )}

              {ebookError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{ebookError}</span>
                </div>
              )}
            </div>
          </div>

          {relatedSeriesItems.length > 0 && (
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
                {relatedSeriesItems.map((sibling) => (
                  <div key={sibling.id} className="w-32 shrink-0 sm:w-36">
                    <AudiobookCoverCard
                      item={sibling}
                      onOpen={(clicked) => onOpenSeriesItem?.(clicked)}
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {relatedSimilarItems.length > 0 && (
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
                {relatedSimilarItems.map((similar) => (
                  <div key={similar.id} className="w-32 shrink-0 sm:w-36">
                    <AudiobookCoverCard
                      item={similar}
                      onOpen={(clicked) => onOpenSimilarItem?.(clicked)}
                    />
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] px-5 py-3.5">
          <p className="text-micro text-[var(--text-muted)]">
            Open the downloaded file in your preferred audiobook player app.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {onToggleSaved && (
              <button
                type="button"
                disabled={saveDisabled}
                aria-pressed={saved}
                data-active={saved}
                onClick={onToggleSaved}
                className="tape-deck-btn h-9 px-3 text-xs disabled:opacity-50"
              >
                {saved && <span className="tape-deck-indicator" aria-hidden="true" />}
                <Bookmark
                  className={`h-3.5 w-3.5 ${saved ? 'fill-amber text-amber' : ''}`}
                  aria-hidden="true"
                />
                <span>{saved ? 'Saved' : 'Save'}</span>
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
            {resolvedHasEbook ? (
              ebookMatch && onOpenLibraryMatch ? (
                <button
                  type="button"
                  aria-label="Open in Ebook Library"
                  onClick={() => onOpenLibraryMatch(ebookMatch)}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[3px] border border-status-success/40 bg-status-success/10 px-3 text-xs font-semibold uppercase tracking-wider text-status-success hover:bg-status-success/20"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>In Ebook Library</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <span className="inline-flex h-9 items-center gap-1.5 rounded-[3px] border border-status-success/40 bg-status-success/10 px-3 text-xs font-semibold uppercase tracking-wider text-status-success">
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>In Ebook Library</span>
                </span>
              )
            ) : csrfToken && !resolvedEbookLookupPending ? (
              <button
                type="button"
                disabled={requestingEbook || ebookRequested}
                onClick={() => void handleRequestEbook()}
                className="tape-deck-btn h-9 px-3.5 text-xs text-amber disabled:opacity-50"
              >
                {requestingEbook ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : ebookRequested ? (
                  <Check className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
                ) : (
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{ebookRequested ? 'Ebook Requested' : 'Request Ebook'}</span>
              </button>
            ) : null}
            <a
              href={item.downloadUrl}
              download
              className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download Audiobook</span>
            </a>
          </div>
        </div>
      </div>
      <ReportIssueModal
        open={reportIssueOpen && issuesAvailable}
        descriptor={buildBookReport('audiobook', item.id, item.title, item.authors[0])}
        csrfToken={csrfToken}
        onClose={() => setReportIssueOpen(false)}
      />
    </div>
  );
}
