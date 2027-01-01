import { Layers, User } from 'lucide-react';
import type { AudiobookItem } from '@homelobby/shared';
import { DEFAULT_AUDIOBOOK_SOURCE_ID, splitPersonNames, type DetailRef } from '../../detail';
import { AudiobookCoverCard } from './AudiobookCoverCard';
import { BookTitleWindow } from './BookTitleWindow';
import { RelatedRail } from './bookTitle/RelatedRail';

export interface AudiobookDetailModalProps {
  /** The library the item came from (the opening ref's source). */
  readonly sourceId?: string;
  readonly item: AudiobookItem | null;
  readonly onClose: () => void;
  readonly onOpenDetail?: (ref: DetailRef) => void;
  readonly csrfToken?: string | null;
  readonly onEbookRequested?: () => void;
  /** Runs after a request made here was cancelled. */
  readonly onRequestCancelled?: () => void;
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

export function createEscapeKeyHandler(
  onClose: () => void,
): (event: Pick<KeyboardEvent, 'key'>) => void {
  return (event) => {
    if (event.key === 'Escape') {
      onClose();
    }
  };
}

/** A library audiobook's window: `BookTitleWindow` plus the page's series and author rails. */
export function AudiobookDetailModal({
  item,
  sourceId = DEFAULT_AUDIOBOOK_SOURCE_ID,
  onClose,
  onOpenDetail,
  csrfToken = null,
  onEbookRequested,
  onRequestCancelled,
  seriesTitle,
  seriesItems,
  onOpenSeriesItem,
  similarItems,
  onOpenSimilarItem,
}: AudiobookDetailModalProps): JSX.Element | null {
  if (!item) {
    return null;
  }

  const relatedSeriesItems = sortAudiobooksBySeriesPosition(
    (seriesItems ?? []).filter((sibling) => sibling.id !== item.id),
  );
  const seriesIdSet = new Set(relatedSeriesItems.map((sibling) => sibling.id));
  const relatedSimilarItems = (similarItems ?? []).filter(
    (candidate) => candidate.id !== item.id && !seriesIdSet.has(candidate.id),
  );
  const firstAuthor = splitPersonNames(item.authors)[0] ?? '';
  const similarHeading = firstAuthor ? `More by ${firstAuthor}` : 'More by this author';

  const rail = (
    items: readonly AudiobookItem[],
    open: ((item: AudiobookItem) => void) | undefined,
  ) =>
    items.map((related) => (
      <div key={related.id} className="w-32 shrink-0 sm:w-36">
        <AudiobookCoverCard item={related} onOpen={(clicked) => open?.(clicked)} />
      </div>
    ));

  return (
    <BookTitleWindow
      key={item.id}
      seed={{
        type: 'library',
        entry: { format: 'audiobook', sourceId, item },
      }}
      csrfToken={csrfToken}
      onClose={onClose}
      {...(onOpenDetail ? { onOpenDetail } : {})}
      {...(onEbookRequested ? { onRequested: () => onEbookRequested() } : {})}
      {...(onRequestCancelled ? { onRequestCancelled } : {})}
      {...(seriesTitle ? { seriesTitle } : {})}
      related={
        <>
          {relatedSeriesItems.length > 0 && (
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
              {rail(relatedSeriesItems, onOpenSeriesItem)}
            </RelatedRail>
          )}
          {relatedSimilarItems.length > 0 && (
            <RelatedRail label={similarHeading} icon={User} heading={similarHeading}>
              {rail(relatedSimilarItems, onOpenSimilarItem)}
            </RelatedRail>
          )}
        </>
      }
    />
  );
}
