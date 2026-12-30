import { withCancelActions } from '../cancelAction';
import { createElement } from 'react';
import {
  BookOpen,
  Bookmark,
  BookmarkCheck,
  Check,
  Download,
  ExternalLink,
  Layers,
  Plus,
  Send,
  User,
} from 'lucide-react';
import {
  FEATURE_IDS,
  type AudiobookItem,
  type BookDiscoverItem,
  type BookFormat,
  type BookItem,
  type BookRequestKind,
  type BookSearchResult,
  type SavedItem,
  type KnownSavedItemKind,
} from '@homelobby/shared';
import { clampList, clampText, safeHref } from '../../lib';
import { getBookCoverUrl, getBookDownloadUrl, postBookRequest } from '../../services';
import { encodeNameEntity } from '../../components/browse/nameEntity';
import { personRef, splitPersonNames } from '../../detail/refs';
import { AudiobookIcon } from '../../components/media/AudiobookIcon';
import type { OverflowMenuItem } from '../../components/ui';
import { actionToMenuItem } from '../renderers/actionHelpers';
import { isRecordOwnedByViewer } from '../ownership';
import type {
  AudiobookActionPayload,
  BookActionPayload,
  BookDiscoverActionPayload,
  BookSearchActionPayload,
  SavedBookActionPayload,
} from '../targets';
import type {
  ActionAvailability,
  TitleActionAdapter,
  TitleActionContext,
  TitleActionItem,
  TitleActionTarget,
} from '../types';

export const BOOKS_QUOTA_INTEGRATION = 'books';
const PREFERRED_EREADER_FORMATS: readonly BookFormat[] = ['epub', 'mobi', 'azw3', 'pdf'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isBookItem(value: unknown): value is BookItem {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'number' &&
    typeof value.title === 'string' &&
    isStringArray(value.authors) &&
    Array.isArray(value.formats)
  );
}

function isBookActionPayload(value: unknown): value is BookActionPayload {
  return isRecord(value) && isBookItem(value.book);
}

function isAudiobookItem(value: unknown): value is AudiobookItem {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.libraryId === 'string' &&
    typeof value.title === 'string' &&
    isStringArray(value.authors)
  );
}

function isAudiobookActionPayload(value: unknown): value is AudiobookActionPayload {
  return isRecord(value) && isAudiobookItem(value.item);
}

function isBookDiscoverItem(value: unknown): value is BookDiscoverItem {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    isStringArray(value.authors) &&
    (value.provider === 'hardcover' || value.provider === 'openlibrary')
  );
}

function isBookDiscoverActionPayload(value: unknown): value is BookDiscoverActionPayload {
  return isRecord(value) && isBookDiscoverItem(value.book);
}

function isBookSearchResult(value: unknown): value is BookSearchResult {
  if (!isRecord(value)) return false;
  return (
    typeof value.externalId === 'string' &&
    typeof value.title === 'string' &&
    isStringArray(value.authors)
  );
}

function isBookSearchActionPayload(value: unknown): value is BookSearchActionPayload {
  return (
    isRecord(value) &&
    isBookSearchResult(value.book) &&
    (value.preferredKind === 'ebook' || value.preferredKind === 'audiobook')
  );
}

function isSavedItem(value: unknown): value is SavedItem {
  if (!isRecord(value)) return false;
  return (
    typeof value.kind === 'string' &&
    typeof value.itemId === 'string' &&
    typeof value.title === 'string' &&
    isStringArray(value.authors)
  );
}

function isSavedBookActionPayload(value: unknown): value is SavedBookActionPayload {
  if (!isRecord(value)) return false;
  return isSavedItem(value.savedItem);
}

function parsePublishYear(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }
  const match = /\b(1[0-9]{3}|2[0-9]{3})\b/.exec(value);
  if (match?.[1]) {
    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const numeric = Number.parseInt(value.trim(), 10);
  return Number.isFinite(numeric) && numeric >= 1000 && numeric <= 9999 ? numeric : null;
}

function pickPreferredFormat(
  formats: ReadonlyArray<{ readonly format: BookFormat }>,
): BookFormat | null {
  for (const preferred of PREFERRED_EREADER_FORMATS) {
    if (formats.some((entry) => entry.format === preferred)) {
      return preferred;
    }
  }
  return formats[0]?.format ?? null;
}

function triggerDownloadUrl(url: string): void {
  if (typeof document === 'undefined') {
    if (typeof window !== 'undefined') {
      window.location.assign(url);
    }
    return;
  }
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = '';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function buildSaveAction(
  savedKind: Extract<KnownSavedItemKind, 'book' | 'audiobook'>,
  itemId: string,
  title: string,
  authors: readonly string[],
  coverUrl: string | null,
  ctx: TitleActionContext,
): TitleActionItem {
  const saved = ctx.saved.isSaved(savedKind, itemId);
  const busy = ctx.saved.isBusy(savedKind, itemId);
  const availability: ActionAvailability = ctx.csrfToken
    ? { state: 'enabled' }
    : { state: 'disabled', reason: 'Sign in required to save items' };

  return {
    id: 'save',
    label: saved ? 'Saved' : 'Save',
    ariaLabel: saved
      ? 'Remove from saved'
      : savedKind === 'audiobook'
        ? 'Save audiobook'
        : 'Save book',
    icon: saved ? BookmarkCheck : Bookmark,
    variant: saved ? 'accent' : 'default',
    active: saved,
    busy,
    availability,
    surfaces: ['window'],
    group: 'tool',
    priority: 10,
    onRun: async () => {
      await ctx.saved.toggle({
        kind: savedKind,
        itemId,
        title: clampText(title, 500),
        authors: clampList(authors, 20, 200),
        coverUrl,
      });
    },
  };
}

function buildBookDownloadAction(
  bookId: number,
  title: string,
  authors: readonly string[],
  formats: ReadonlyArray<{ readonly format: BookFormat }>,
  onDownloadClick: (() => void) | undefined,
): TitleActionItem {
  const safeFormats: Array<{ readonly format: BookFormat; readonly url: string }> = [];
  for (const fmt of formats) {
    const raw = getBookDownloadUrl(bookId, fmt.format, { title, authors });
    const url = safeHref(raw);
    if (url !== undefined) {
      safeFormats.push({ format: fmt.format, url });
    }
  }

  if (safeFormats.length === 0) {
    return {
      id: 'download',
      label: 'Download',
      ariaLabel: 'Download unavailable',
      icon: Download,
      variant: 'default',
      availability: { state: 'disabled', reason: 'Download unavailable' },
      surfaces: ['window', 'modal-formats'],
      group: 'consume',
      priority: 15,
    };
  }

  const primaryFormat = safeFormats[0]!;
  const primaryUpper = primaryFormat.format.toUpperCase();

  if (safeFormats.length === 1) {
    return {
      id: 'download',
      label: `Download ${primaryUpper}`,
      ariaLabel: `Download ${title} (${primaryUpper})`,
      icon: Download,
      variant: 'accent',
      availability: { state: 'enabled' },
      surfaces: ['window', 'modal-formats'],
      group: 'consume',
      priority: 15,
      href: primaryFormat.url,
      download: true,
      ...(onDownloadClick ? { onRun: onDownloadClick } : {}),
    };
  }

  const extraFormatMenuItems: OverflowMenuItem[] = safeFormats.slice(1).map((entry) => {
    const upper = entry.format.toUpperCase();
    return {
      key: `download-${entry.format}`,
      label: `Download ${upper}`,
      title: `Download ${title} (${upper})`,
      icon: createElement(Download, { className: 'h-3.5 w-3.5', 'aria-hidden': 'true' }),
      onSelect: () => {
        onDownloadClick?.();
        triggerDownloadUrl(entry.url);
      },
    };
  });

  return {
    id: 'download',
    label: `Download ${primaryUpper}`,
    ariaLabel: `Download ${title} (${primaryUpper})`,
    icon: Download,
    variant: 'accent',
    availability: { state: 'enabled' },
    surfaces: ['window', 'modal-formats'],
    group: 'consume',
    priority: 15,
    href: primaryFormat.url,
    download: true,
    ...(onDownloadClick ? { onRun: onDownloadClick } : {}),
    menuItems: extraFormatMenuItems,
  };
}

function buildSendToEreaderAction(
  bookId: number,
  title: string,
  authors: readonly string[],
  formats: ReadonlyArray<{ readonly format: BookFormat }>,
  sending: boolean,
  _onBeforeNavigate: (() => void) | undefined,
  onSentToEreader: ((message: string) => void) | undefined,
  ctx: TitleActionContext,
): TitleActionItem | null {
  if (!ctx.ereaders.smtpConfigured || !ctx.featureAvailable(FEATURE_IDS.ereaderDelivery)) {
    return null;
  }

  const preferredFormat = pickPreferredFormat(formats);
  if (preferredFormat === null) {
    return null;
  }

  const devices = ctx.ereaders.devices;
  const sendToDevice = async (deviceId: number): Promise<void> => {
    const result = await ctx.ereaders.send(bookId, {
      format: preferredFormat,
      deviceId,
      title,
      authors: [...authors],
    });
    const message = `Sent "${title}" to ${result.sentTo} (${result.format.toUpperCase()}).`;
    ctx.toast.success(message);
    onSentToEreader?.(message);
  };

  if (devices.length === 1) {
    const onlyDevice = devices[0]!;
    return {
      id: 'send-to-ereader',
      label: sending ? 'Sending…' : 'Send to e-Reader',
      ariaLabel: `Send ${title} to ${onlyDevice.label}`,
      icon: Send,
      variant: 'accent',
      busy: sending,
      availability: ctx.csrfToken
        ? { state: 'enabled' }
        : { state: 'disabled', reason: 'Sign in required to send to e-Reader' },
      surfaces: ['window', 'modal-formats'],
      group: 'tool',
      priority: 85,
      onRun: () => sendToDevice(onlyDevice.id),
    };
  }

  return {
    id: 'send-to-ereader',
    label: sending ? 'Sending…' : 'Send to e-Reader',
    ariaLabel: `Send ${title} to e-Reader`,
    icon: Send,
    variant: 'accent',
    busy: sending,
    availability: ctx.csrfToken
      ? { state: 'enabled' }
      : { state: 'disabled', reason: 'Sign in required to send to e-Reader' },
    surfaces: ['window', 'modal-formats'],
    group: 'tool',
    priority: 85,
  };
}

export interface EreaderBookInfo {
  readonly bookId: number;
  readonly title: string;
  readonly authors: readonly string[];
  readonly format: BookFormat;
  readonly onBeforeNavigate?: () => void;
  readonly onSentToEreader?: (message: string) => void;
}

/** Extracts book metadata needed by the inline Send to e-Reader panel from a `TitleActionTarget`. */
export function extractEreaderBookInfo(target: TitleActionTarget): EreaderBookInfo | null {
  if (target.kind !== 'book') {
    return null;
  }
  if (isBookActionPayload(target.payload)) {
    const format = pickPreferredFormat(target.payload.book.formats);
    if (format === null) return null;
    return {
      bookId: target.payload.book.id,
      title: target.payload.book.title,
      authors: target.payload.book.authors,
      format,
      ...(target.payload.onBeforeNavigate ? { onBeforeNavigate: target.payload.onBeforeNavigate } : {}),
      ...(target.payload.onSentToEreader ? { onSentToEreader: target.payload.onSentToEreader } : {}),
    };
  }
  if (isBookItem(target.payload)) {
    const format = pickPreferredFormat(target.payload.formats);
    if (format === null) return null;
    return {
      bookId: target.payload.id,
      title: target.payload.title,
      authors: target.payload.authors,
      format,
    };
  }
  return null;
}

function buildNavigationActions(
  seriesName: string | null | undefined,
  authors: readonly string[],
  onOpenSeries: (() => void) | undefined,
  onOpenAuthor: ((author: string) => void) | undefined,
  onBeforeNavigate: (() => void) | undefined,
  ctx: TitleActionContext,
): TitleActionItem[] {
  const items: TitleActionItem[] = [];
  const trimmedSeries = seriesName?.trim() ?? '';
  if (trimmedSeries.length > 0) {
    items.push({
      id: 'open-series',
      label: `Series: ${trimmedSeries}`,
      ariaLabel: `Browse series ${trimmedSeries}`,
      icon: Layers,
      variant: 'default',
      availability: { state: 'enabled' },
      surfaces: ['window'],
      priority: 60,
      onRun: () => {
        if (onOpenSeries) {
          onOpenSeries();
          return;
        }
        onBeforeNavigate?.();
        ctx.navigate(`browse:book-series/${encodeNameEntity(trimmedSeries)}`);
      },
    });
  }

  const firstAuthor = splitPersonNames(authors)[0] ?? '';
  if (firstAuthor.length > 0) {
    items.push({
      id: 'open-author',
      label: `More by ${firstAuthor}`,
      ariaLabel: `More by ${firstAuthor}`,
      icon: User,
      variant: 'default',
      availability: { state: 'enabled' },
      surfaces: ['window'],
      priority: 65,
      onRun: () => {
        if (onOpenAuthor) {
          onOpenAuthor(firstAuthor);
          return;
        }
        ctx.openDetail(personRef('book-authors', encodeURIComponent(firstAuthor)));
      },
    });
  }

  return items;
}

/** Fills a request button's slot while the library lookup is still running, so nothing reshuffles. */
function checkingLibraryAction(
  slot: Pick<TitleActionItem, 'id' | 'icon' | 'priority' | 'quota' | 'group'>,
): TitleActionItem {
  return {
    ...slot,
    label: 'Checking library…',
    ariaLabel: 'Checking library…',
    variant: 'default',
    busy: true,
    pending: true,
    availability: { state: 'disabled', reason: 'Checking the library' },
    surfaces: ['window'],
  };
}

function resolveOwnedBookActions(
  payload: BookActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  const { book } = payload;
  const items: TitleActionItem[] = [];

  items.push(
    buildSaveAction(
      'book',
      String(book.id),
      book.title,
      book.authors,
      book.hasCover ? getBookCoverUrl(book.id, 'thumb') : null,
      ctx,
    ),
  );

  items.push(
    buildBookDownloadAction(
      book.id,
      book.title,
      book.authors,
      book.formats,
      payload.onDownloadClick,
    ),
  );

  const sendAction = buildSendToEreaderAction(
    book.id,
    book.title,
    book.authors,
    book.formats,
    Boolean(payload.sendingToEreader),
    payload.onBeforeNavigate,
    payload.onSentToEreader,
    ctx,
  );
  if (sendAction !== null) {
    items.push(sendAction);
  }

  const hasAudiobook = book.hasAudiobook ?? payload.hasAudiobook ?? false;
  const lookupPending =
    book.hasAudiobook === undefined ? Boolean(payload.audiobookLookupPending) : false;
  const requesting = Boolean(payload.requestingAudiobook);
  const requested = Boolean(payload.audiobookRequested);

  const offerRequest = !hasAudiobook && Boolean(ctx.csrfToken || payload.onRequestAudiobook);
  if (offerRequest && lookupPending && !requested) {
    items.push(
      checkingLibraryAction({
        id: 'request-missing-format',
        icon: AudiobookIcon,
        priority: 35,
        quota: { integration: BOOKS_QUOTA_INTEGRATION, kind: 'audiobook' },
      }),
    );
  } else if (offerRequest) {
    const availability: ActionAvailability = requested
      ? { state: 'disabled', reason: 'Audiobook already requested' }
      : { state: 'enabled' };
    items.push({
      id: 'request-missing-format',
      label: requested
        ? 'Audiobook requested'
        : requesting
          ? 'Requesting…'
          : 'Request audiobook',
      ariaLabel: requested ? 'Audiobook requested' : 'Request audiobook',
      icon: requested ? Check : AudiobookIcon,
      variant: requested ? 'default' : 'accent',
      busy: requesting,
      availability,
      surfaces: ['window'],
      priority: 35,
      quota: { integration: BOOKS_QUOTA_INTEGRATION, kind: 'audiobook' },
      onRun: async () => {
        if (payload.onRequestAudiobook) {
          const ok = await payload.onRequestAudiobook();
          if (ok !== false) {
            void ctx.quotas.refresh();
          }
          return;
        }
        if (!ctx.csrfToken) {
          ctx.toast.error('Session CSRF token missing. Please refresh.');
          return;
        }
        await postBookRequest(
          {
            kind: 'audiobook',
            externalId: null,
            title: book.title,
            authors: [...book.authors],
            publishYear: parsePublishYear(book.published),
            isbn: null,
            coverUrl: null,
            provider: null,
            seriesName: payload.seriesName ?? null,
            seriesPosition: book.seriesPosition ?? null,
            sourceUrl: null,
            note: '',
          },
          ctx.csrfToken,
        );
        ctx.toast.success('Audiobook request submitted.');
        void ctx.quotas.refresh();
        payload.onAudiobookRequested?.();
      },
    });
  }

  items.push(
    ...buildNavigationActions(
      payload.seriesName ?? book.seriesName,
      book.authors,
      payload.onOpenSeries,
      payload.onOpenAuthor,
      payload.onBeforeNavigate,
      ctx,
    ),
  );

  return withCancelActions(items, payload.cancelControls, ctx);
}

function resolveOwnedAudiobookActions(
  payload: AudiobookActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  const { item } = payload;
  const items: TitleActionItem[] = [];

  items.push(
    buildSaveAction(
      'audiobook',
      item.id,
      item.title,
      item.authors,
      item.coverUrl || null,
      ctx,
    ),
  );

  const downloadHref = safeHref(item.downloadUrl);
  if (downloadHref !== undefined) {
    items.push({
      id: 'download',
      label: 'Download',
      ariaLabel: `Download ${item.title}`,
      icon: Download,
      variant: 'accent',
      availability: { state: 'enabled' },
      surfaces: ['window', 'modal-formats'],
      priority: 15,
      href: downloadHref,
      download: true,
      ...(payload.onDownloadClick ? { onRun: payload.onDownloadClick } : {}),
    });
  } else {
    items.push({
      id: 'download',
      label: 'Download',
      ariaLabel: 'Download unavailable',
      icon: Download,
      variant: 'default',
      availability: { state: 'disabled', reason: 'Download unavailable' },
      surfaces: ['window', 'modal-formats'],
      priority: 15,
    });
  }

  const hasEbook = item.hasEbook ?? payload.hasEbook ?? false;
  const lookupPending =
    item.hasEbook === undefined ? Boolean(payload.ebookLookupPending) : false;
  const requesting = Boolean(payload.requestingEbook);
  const requested = Boolean(payload.ebookRequested);

  const offerRequest = !hasEbook && Boolean(ctx.csrfToken || payload.onRequestEbook);
  if (offerRequest && lookupPending && !requested) {
    items.push(
      checkingLibraryAction({
        id: 'request-missing-format',
        icon: BookOpen,
        priority: 35,
        quota: { integration: BOOKS_QUOTA_INTEGRATION, kind: 'ebook' },
      }),
    );
  } else if (offerRequest) {
    const availability: ActionAvailability = requested
      ? { state: 'disabled', reason: 'Ebook already requested' }
      : { state: 'enabled' };
    items.push({
      id: 'request-missing-format',
      label: requested ? 'Ebook requested' : requesting ? 'Requesting…' : 'Request ebook',
      ariaLabel: requested ? 'Ebook requested' : 'Request ebook',
      icon: requested ? Check : BookOpen,
      variant: requested ? 'default' : 'accent',
      busy: requesting,
      availability,
      surfaces: ['window'],
      priority: 35,
      quota: { integration: BOOKS_QUOTA_INTEGRATION, kind: 'ebook' },
      onRun: async () => {
        if (payload.onRequestEbook) {
          const ok = await payload.onRequestEbook();
          if (ok !== false) {
            void ctx.quotas.refresh();
          }
          return;
        }
        if (!ctx.csrfToken) {
          ctx.toast.error('Session CSRF token missing. Please refresh.');
          return;
        }
        await postBookRequest(
          {
            kind: 'ebook',
            externalId: null,
            title: item.title,
            authors: [...item.authors],
            publishYear: parsePublishYear(item.publishedYear),
            isbn: null,
            coverUrl: null,
            provider: null,
            seriesName: item.seriesName,
            seriesPosition: null,
            sourceUrl: null,
            note: '',
          },
          ctx.csrfToken,
        );
        ctx.toast.success('eBook request submitted.');
        void ctx.quotas.refresh();
        payload.onEbookRequested?.();
      },
    });
  }

  const cleanAudiobookSeries = item.seriesName?.replace(/\s+#[\d.]+$/, '').trim() || null;

  items.push(
    ...buildNavigationActions(
      cleanAudiobookSeries,
      item.authors,
      payload.onOpenSeries,
      payload.onOpenAuthor,
      payload.onBeforeNavigate,
      ctx,
    ),
  );

  return withCancelActions(items, payload.cancelControls, ctx);
}

function resolveDiscoverBookActions(
  payload: BookDiscoverActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  const { book, existingRequest } = payload;
  const items: TitleActionItem[] = [];

  if (existingRequest !== undefined) {
    if (existingRequest.status === 'available' && existingRequest.onOpenLibrary) {
      // Navigates inside Home Lobby to the library page; the launch link into the library's own app
      // is the separate `open-in-app` action from the shared adapter.
      items.push({
        id: 'open-library',
        label: 'Open in library',
        ariaLabel: 'Open in library',
        icon: BookOpen,
        variant: 'accent',
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'consume',
        priority: 12,
        onRun: existingRequest.onOpenLibrary,
      });
    }
    const canViewRequest =
      existingRequest.onViewRequest !== undefined &&
      (ctx.isAdmin ||
        (existingRequest.requestedBy === undefined && !('requestedByViewer' in existingRequest)
          ? ctx.username !== null
          : isRecordOwnedByViewer(existingRequest, ctx.username)));
    if (canViewRequest && existingRequest.onViewRequest !== undefined) {
      items.push({
        id: 'view-request',
        label: 'View request',
        ariaLabel: 'View request',
        icon: ExternalLink,
        variant: 'accent',
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'request',
        priority: 20,
        onRun: existingRequest.onViewRequest,
      });
    }
  } else {
    const canRequest = payload.canRequest ?? true;
    const hasEbook = Boolean(payload.hasEbook);
    const hasAudiobook = Boolean(payload.hasAudiobook);
    const ebookLookupPending = Boolean(payload.ebookLookupPending);
    const audiobookLookupPending = Boolean(payload.audiobookLookupPending);
    const ebookRequested = Boolean(payload.ebookRequested);
    const audiobookRequested = Boolean(payload.audiobookRequested);
    const submittingKind = payload.submittingKind ?? null;
    const note = payload.note?.trim() ?? '';

    const submitDiscoverRequest = async (kind: BookRequestKind): Promise<void> => {
      if (payload.onRequest) {
        const ok = await payload.onRequest(kind);
        if (ok !== false) {
          void ctx.quotas.refresh();
        }
        return;
      }
      if (!ctx.csrfToken) {
        ctx.toast.error('Session CSRF token missing. Please refresh.');
        return;
      }
      if (!canRequest) {
        ctx.toast.error('Book requests are currently unavailable.');
        return;
      }
      await postBookRequest(
        {
          kind,
          externalId: book.id,
          title: book.title,
          authors: [...book.authors],
          publishYear: book.year,
          isbn: book.isbn,
          coverUrl: book.coverUrl,
          provider: book.provider,
          seriesName: book.seriesName,
          seriesPosition: book.seriesPosition,
          sourceUrl: null,
          note,
        },
        ctx.csrfToken,
      );
      ctx.toast.success(
        kind === 'ebook' ? 'eBook request submitted.' : 'Audiobook request submitted.',
      );
      void ctx.quotas.refresh();
      payload.onRequested?.(kind, book);
    };

    const showEbook = !hasEbook;
    const showAudiobook = !hasAudiobook;

    let ebookAction: TitleActionItem | null = null;
    if (showEbook && ebookLookupPending && !ebookRequested) {
      ebookAction = checkingLibraryAction({
        id: 'request',
        icon: BookOpen,
        group: 'request',
        priority: 10,
        quota: { integration: BOOKS_QUOTA_INTEGRATION, kind: 'ebook' },
      });
    } else if (showEbook) {
      let ebookAvailability: ActionAvailability;
      let ebookLabel: string;
      if (ebookRequested) {
        ebookAvailability = { state: 'disabled', reason: 'eBook already requested' };
        ebookLabel = 'eBook Requested';
      } else if (!canRequest) {
        ebookAvailability = {
          state: 'disabled',
          reason: 'Book requests are currently unavailable',
        };
        ebookLabel = 'Request eBook';
      } else {
        ebookAvailability = { state: 'enabled' };
        ebookLabel = submittingKind === 'ebook' ? 'Requesting…' : 'Request eBook';
      }

      ebookAction = {
        id: 'request',
        label: ebookLabel,
        ariaLabel: ebookRequested ? 'eBook Requested' : 'Request eBook',
        icon: ebookRequested ? Check : BookOpen,
        variant: ebookAvailability.state === 'enabled' || ebookRequested ? 'accent' : 'default',
        active: ebookRequested,
        busy: submittingKind === 'ebook',
        availability: ebookAvailability,
        surfaces: ['window'],
        group: 'request',
        priority: 10,
        quota: { integration: BOOKS_QUOTA_INTEGRATION, kind: 'ebook' },
        onRun: () => submitDiscoverRequest('ebook'),
      };
    }

    let audiobookAction: TitleActionItem | null = null;
    if (showAudiobook && audiobookLookupPending && !audiobookRequested) {
      audiobookAction = checkingLibraryAction({
        id: 'request-missing-format',
        icon: AudiobookIcon,
        group: 'request',
        priority: 20,
        quota: { integration: BOOKS_QUOTA_INTEGRATION, kind: 'audiobook' },
      });
    } else if (showAudiobook) {
      let audioAvailability: ActionAvailability;
      let audioLabel: string;
      if (audiobookRequested) {
        audioAvailability = { state: 'disabled', reason: 'Audiobook already requested' };
        audioLabel = 'Audiobook requested';
      } else if (!canRequest) {
        audioAvailability = {
          state: 'disabled',
          reason: 'Book requests are currently unavailable',
        };
        audioLabel = 'Request audiobook';
      } else {
        audioAvailability = { state: 'enabled' };
        audioLabel = submittingKind === 'audiobook' ? 'Requesting…' : 'Request audiobook';
      }

      audiobookAction = {
        id: 'request-missing-format',
        label: audioLabel,
        ariaLabel: audiobookRequested ? 'Audiobook requested' : 'Request audiobook',
        icon: audiobookRequested ? Check : AudiobookIcon,
        variant: audioAvailability.state === 'enabled' || audiobookRequested ? 'accent' : 'default',
        active: audiobookRequested,
        busy: submittingKind === 'audiobook',
        availability: audioAvailability,
        surfaces: ['window'],
        group: 'request',
        priority: 20,
        quota: { integration: BOOKS_QUOTA_INTEGRATION, kind: 'audiobook' },
        onRun: () => submitDiscoverRequest('audiobook'),
      };
    }

    if (ebookAction !== null) {
      if (ebookRequested && audiobookAction !== null) {
        items.push({
          ...ebookAction,
          menuItems: [actionToMenuItem(audiobookAction, ctx)],
        });
      } else if (audiobookRequested && audiobookAction !== null) {
        items.push({
          ...ebookAction,
          menuItems: [actionToMenuItem(audiobookAction, ctx)],
        });
      } else {
        items.push(ebookAction);
        if (audiobookAction !== null) {
          items.push(audiobookAction);
        }
      }
    } else if (audiobookAction !== null) {
      items.push(audiobookAction);
    }
  }

  items.push(
    ...buildNavigationActions(
      book.seriesName,
      book.authors,
      payload.onOpenSeries,
      payload.onOpenAuthor,
      payload.onBeforeNavigate,
      ctx,
    ),
  );

  return withCancelActions(items, payload.cancelControls, ctx);
}

function resolveBookSearchActions(
  payload: BookSearchActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  const { book, preferredKind } = payload;
  const canRequest = payload.canRequest ?? true;
  const alreadyOwned =
    preferredKind === 'audiobook' ? Boolean(payload.hasAudiobook) : Boolean(payload.hasEbook);
  const requested = Boolean(payload.requested);
  const requesting = Boolean(payload.requesting);

  let availability: ActionAvailability;
  let label: string;
  if (alreadyOwned) {
    availability = { state: 'disabled', reason: 'Already in library' };
    label = 'In library';
  } else if (requested) {
    availability = { state: 'disabled', reason: 'Already requested' };
    label = 'Requested';
  } else if (!canRequest) {
    availability = { state: 'disabled', reason: 'Book requests are currently unavailable' };
    label = preferredKind === 'audiobook' ? 'Request audiobook' : 'Request';
  } else {
    availability = { state: 'enabled' };
    label = requesting
      ? 'Requesting…'
      : preferredKind === 'audiobook'
        ? 'Request audiobook'
        : 'Request';
  }

  const items: TitleActionItem[] = [
    {
      id: 'request',
      label,
      ariaLabel: label,
      icon: requested || alreadyOwned ? Check : Plus,
      variant: availability.state === 'enabled' ? 'accent' : 'default',
      busy: requesting,
      availability,
      surfaces: ['window'],
      priority: 30,
      quota: { integration: BOOKS_QUOTA_INTEGRATION, kind: preferredKind },
      onRun: async () => {
        if (payload.onRequest) {
          await payload.onRequest(book, preferredKind);
          void ctx.quotas.refresh();
          return;
        }
        if (!ctx.csrfToken) {
          ctx.toast.error('Session CSRF token missing. Please refresh.');
          return;
        }
        await postBookRequest(
          {
            kind: preferredKind,
            externalId: book.externalId,
            title: book.title,
            authors: [...book.authors],
            publishYear: book.publishYear,
            isbn: book.isbn,
            coverUrl: book.coverUrl,
            provider: book.provider ?? null,
            seriesName: book.seriesName ?? null,
            seriesPosition: book.seriesPosition ?? null,
            sourceUrl: book.sourceUrl ?? null,
            note: '',
          },
          ctx.csrfToken,
        );
        ctx.toast.success(
          preferredKind === 'ebook' ? 'eBook request submitted.' : 'Audiobook request submitted.',
        );
        void ctx.quotas.refresh();
      },
    },
  ];

  items.push(
    ...buildNavigationActions(
      book.seriesName,
      book.authors,
      undefined,
      undefined,
      undefined,
      ctx,
    ),
  );

  return items;
}

function resolveSavedBookActions(
  target: TitleActionTarget,
  payload: SavedBookActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  const items: TitleActionItem[] = [];
  if (payload.savedItem !== undefined) {
    const saved = payload.savedItem;
    const savedKind = target.kind === 'audiobook' ? 'audiobook' : 'book';
    items.push(
      buildSaveAction(
        savedKind,
        saved.itemId,
        saved.title,
        saved.authors,
        saved.coverUrl,
        ctx,
      ),
    );
  }
  return items;
}

/**
 * Capability-driven title action adapter for books and audiobooks across any registered
 * library or discovery source. Matches strictly on `target.kind`, never on integration names.
 */
export const booksAdapter: TitleActionAdapter = {
  id: 'books',
  requiresAnyFeature: [FEATURE_IDS.books, FEATURE_IDS.audiobooks],

  matches(target: TitleActionTarget): boolean {
    return (
      target.kind === 'book' ||
      target.kind === 'audiobook' ||
      target.kind === 'book-discovery' ||
      target.kind === 'book-search'
    );
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    if (target.kind === 'book') {
      if (isBookActionPayload(target.payload)) {
        return resolveOwnedBookActions(target.payload, ctx);
      }
      if (isBookItem(target.payload)) {
        return resolveOwnedBookActions({ book: target.payload }, ctx);
      }
      if (isSavedBookActionPayload(target.payload)) {
        return resolveSavedBookActions(target, target.payload, ctx);
      }
      return [];
    }

    if (target.kind === 'audiobook') {
      if (isAudiobookActionPayload(target.payload)) {
        return resolveOwnedAudiobookActions(target.payload, ctx);
      }
      if (isAudiobookItem(target.payload)) {
        return resolveOwnedAudiobookActions({ item: target.payload }, ctx);
      }
      if (isSavedBookActionPayload(target.payload)) {
        return resolveSavedBookActions(target, target.payload, ctx);
      }
      return [];
    }

    if (target.kind === 'book-discovery') {
      if (isBookDiscoverActionPayload(target.payload)) {
        return resolveDiscoverBookActions(target.payload, ctx);
      }
      if (isBookDiscoverItem(target.payload)) {
        return resolveDiscoverBookActions({ book: target.payload }, ctx);
      }
      return [];
    }

    if (target.kind === 'book-search' && isBookSearchActionPayload(target.payload)) {
      return resolveBookSearchActions(target.payload, ctx);
    }

    return [];
  },
};

export const adapter: TitleActionAdapter = booksAdapter;
