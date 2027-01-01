import { useId, useState, type ReactNode } from 'react';
import {
  REQUEST_STATUS_LABELS,
  type BookDiscoverItem,
  type BookRequestKind,
  type LibraryItemResponse,
} from '@homelobby/shared';
import {
  TitleToolRow,
  audiobookActionTarget,
  bookActionTarget,
  bookDiscoverActionTarget,
  useOpenTitleDetail,
} from '../../actions';
import { personRef, splitPersonNames, type DetailRef } from '../../detail';
import { Modal, StatusChip, toneForRequestStatus } from '../ui';
import { BookTitleHeader } from './bookTitle/BookTitleHeader';
import { buildBookRequest } from './bookTitle/payload';
import { resolveTitleSeries } from './bookTitle/series';
import { useLibraryCopies } from './bookTitle/useLibraryCopies';
import { useTitleRequests, type SeededRequest } from './bookTitle/useTitleRequests';
import { LibraryFormatsView, matchKey, type LibraryFormatContext } from './libraryFormats';

/** What the window was opened with: a catalogue book, or one library copy. */
export type BookTitleSeed =
  | {
      readonly type: 'catalogue';
      readonly book: BookDiscoverItem;
      /** A request the opener already knows about. */
      readonly request?: SeededRequest;
    }
  | {
      readonly type: 'library';
      readonly entry: Extract<LibraryItemResponse, { format: 'ebook' | 'audiobook' }>;
    };

export interface BookTitleWindowProps {
  readonly seed: BookTitleSeed;
  readonly csrfToken: string | null;
  readonly onClose: () => void;
  readonly onOpenDetail?: (ref: DetailRef) => void;
  readonly canRequest?: boolean;
  readonly onRequested?: (kind: BookRequestKind) => void;
  readonly onRequestCancelled?: () => void;
  readonly onDownloadClick?: () => void;
  readonly seriesTitle?: string;
  /** Related-title rails supplied by the hosting page. */
  readonly related?: ReactNode;
}

const KIND_LABELS: Record<BookRequestKind, string> = { ebook: 'eBook', audiobook: 'Audiobook' };

function withMatches(
  entry: LibraryItemResponse,
  matches: readonly NonNullable<LibraryItemResponse['item']['libraryMatches']>[number][],
): LibraryItemResponse {
  const libraryMatches = [...matches];
  switch (entry.format) {
    case 'ebook':
      return { ...entry, item: { ...entry.item, libraryMatches } };
    case 'audiobook':
      return { ...entry, item: { ...entry.item, libraryMatches } };
    case 'comic':
      return { ...entry, item: { ...entry.item, libraryMatches } };
  }
}

/**
 * The one book window, whatever card opened it: it finds the library copies and the viewer's
 * requests itself. Hosts must key it by the seed so every title starts clean.
 */
export function BookTitleWindow({
  seed,
  csrfToken,
  onClose,
  onOpenDetail,
  canRequest = true,
  onRequested,
  onRequestCancelled,
  onDownloadClick,
  seriesTitle,
  related,
}: BookTitleWindowProps): JSX.Element {
  const noteInputId = useId();
  const contextOpenDetail = useOpenTitleDetail();
  const openDetail = onOpenDetail ?? contextOpenDetail;
  const [note, setNote] = useState<string>('');

  const catalogue = seed.type === 'catalogue' ? seed.book : null;
  const own = seed.type === 'library' ? seed.entry : null;
  const identity = seed.type === 'catalogue' ? seed.book : seed.entry.item;
  const title = identity.title;
  const authors = splitPersonNames(identity.authors);

  const copies = useLibraryCopies(own, title, identity.authors);
  const loaded: LibraryItemResponse[] = copies.matches.flatMap((match) => {
    const state = copies.states.get(matchKey(match));
    return state?.status === 'done' && state.entry !== null ? [state.entry] : [];
  });
  const entries = own !== null ? [own, ...loaded] : loaded;
  const ebookEntry = entries.find((e) => e.format === 'ebook');
  const audiobookEntry = entries.find((e) => e.format === 'audiobook');
  const ebook = ebookEntry?.format === 'ebook' ? ebookEntry.item : null;
  const audiobook = audiobookEntry?.format === 'audiobook' ? audiobookEntry.item : null;
  const series = resolveTitleSeries({
    seriesTitle: seriesTitle ?? null,
    catalogue,
    ebook,
    audiobook,
  });

  // A catalogue window switches to library tools only once every copy has answered.
  const preferred = seed.type === 'catalogue' ? seed.request?.kind : seed.entry.format;
  const preferredEntry = preferred === 'audiobook' ? audiobookEntry : ebookEntry;
  const primary =
    own ??
    (copies.settled
      ? (preferredEntry ?? ebookEntry ?? audiobookEntry ?? loaded[0] ?? null)
      : null);

  // Pairing flags the server stamped on a library item answer before the lookup does.
  const flags: Partial<Record<BookRequestKind, boolean | undefined>> =
    own?.format === 'ebook'
      ? { ebook: true, audiobook: own.item.hasAudiobook }
      : own?.format === 'audiobook'
        ? { audiobook: true, ebook: own.item.hasEbook }
        : {};
  const owned = (kind: BookRequestKind): boolean => flags[kind] === true || copies.isHeld(kind);
  const pending = (kind: BookRequestKind): boolean =>
    !owned(kind) && flags[kind] === undefined && copies.isPending(kind);

  const requests = useTitleRequests({
    csrfToken,
    canRequest,
    externalId: catalogue?.id ?? null,
    title,
    authors: identity.authors,
    seeded: seed.type === 'catalogue' ? (seed.request ?? null) : null,
    buildPayload: (kind) =>
      buildBookRequest(kind, {
        catalogue,
        ebook: own?.format === 'ebook' ? own.item : null,
        audiobook: own?.format === 'audiobook' ? own.item : null,
        seriesTitle: seriesTitle ?? null,
        note,
      }),
    ...(onRequested ? { onRequested } : {}),
    ...(onRequestCancelled ? { onRequestCancelled } : {}),
  });

  const shared = {
    cancelControls: requests.cancelControls,
    onBeforeNavigate: onClose,
    ...(onOpenDetail
      ? {
          onOpenAuthor: (author: string) =>
            onOpenDetail(personRef('book-authors', encodeURIComponent(author))),
        }
      : {}),
  };

  const libraryTarget = (): ReturnType<typeof bookActionTarget> | null => {
    if (primary?.format === 'ebook') {
      // The window has already decided ownership, so the adapter must not re-read the item flag.
      const { hasAudiobook: _flag, ...book } = primary.item;
      return bookActionTarget(book, {
        ...shared,
        integration: primary.sourceId,
        hasAudiobook: owned('audiobook'),
        audiobookLookupPending: pending('audiobook'),
        requestingAudiobook: requests.submittingKind === 'audiobook',
        audiobookRequested: requests.isRequested('audiobook'),
        ...(csrfToken ? { onRequestAudiobook: () => requests.submit('audiobook') } : {}),
        ...(onDownloadClick ? { onDownloadClick } : {}),
        seriesName: series?.name ?? null,
      });
    }
    if (primary?.format === 'audiobook') {
      const { hasEbook: _flag, ...item } = primary.item;
      return audiobookActionTarget(series ? { ...item, seriesName: series.name } : item, {
        ...shared,
        integration: primary.sourceId,
        hasEbook: owned('ebook'),
        ebookLookupPending: pending('ebook'),
        requestingEbook: requests.submittingKind === 'ebook',
        ebookRequested: requests.isRequested('ebook'),
        ...(csrfToken ? { onRequestEbook: () => requests.submit('ebook') } : {}),
        ...(onDownloadClick ? { onDownloadClick } : {}),
      });
    }
    return null;
  };

  const actionTarget =
    libraryTarget() ??
    (catalogue
      ? bookDiscoverActionTarget(
          series
            ? { ...catalogue, seriesName: series.name, seriesPosition: series.position }
            : catalogue,
          {
            ...shared,
            canRequest,
            hasEbook: owned('ebook'),
            hasAudiobook: owned('audiobook'),
            ebookLookupPending: pending('ebook'),
            audiobookLookupPending: pending('audiobook'),
            submittingKind: requests.submittingKind,
            ebookRequested: requests.isRequested('ebook'),
            audiobookRequested: requests.isRequested('audiobook'),
            note,
            onRequest: requests.submit,
          },
        )
      : null);

  const chips = [...requests.tracked].flatMap(([kind, request]) =>
    request.status === null
      ? []
      : [
          <StatusChip
            key={kind}
            tone={toneForRequestStatus(request.status)}
            label={
              requests.tracked.size > 1
                ? `${KIND_LABELS[kind]}: ${REQUEST_STATUS_LABELS[request.status]}`
                : REQUEST_STATUS_LABELS[request.status]
            }
          />,
        ],
  );

  const offersRequest = (['ebook', 'audiobook'] as const).some(
    (kind) => !owned(kind) && !requests.isRequested(kind),
  );
  const formatsCtx: LibraryFormatContext = {
    csrfToken,
    onOpenAccount: onClose,
    ...(onDownloadClick ? { onDownloadClick } : {}),
  };
  const closeLabel =
    own === null
      ? 'Close book request modal'
      : own.format === 'ebook'
        ? 'Close book details'
        : 'Close audiobook details';

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="lg"
      closeLabel={closeLabel}
      {...(audiobook
        ? {
            footer: (
              <p className="w-full text-micro text-ink-muted">
                Open the downloaded file in your preferred audiobook player app.
              </p>
            ),
          }
        : {})}
    >
      <BookTitleHeader
        title={title}
        authors={authors}
        catalogue={catalogue}
        ebook={ebook}
        audiobook={audiobook}
        audiobookSeed={own?.format === 'audiobook'}
        series={series}
        openDetail={openDetail}
        statusChips={chips}
        actions={
          actionTarget ? <TitleToolRow target={actionTarget} csrfToken={csrfToken} /> : null
        }
      >
        {catalogue && offersRequest && (
          <div className="pt-1">
            <label
              htmlFor={noteInputId}
              className="mb-1 block text-micro font-semibold uppercase tracking-wider text-ink-secondary"
            >
              Request Note (Optional)
            </label>
            <input
              id={noteInputId}
              name="book-request-note"
              type="text"
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Edition, narrator, or format preference…"
              className="h-9 w-full rounded-ctl border border-line bg-obsidian px-3 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
            />
          </div>
        )}
      </BookTitleHeader>

      {primary !== null && (
        <LibraryFormatsView
          primary={withMatches(primary, copies.matches)}
          ctx={formatsCtx}
          fetched={copies.states}
        />
      )}

      {related}
    </Modal>
  );
}
