import { Mail, Send } from 'lucide-react';
import { EMPTY_TITLE_LINKS, EMPTY_WATCHLIST } from '../emptyApis';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type AudiobookItem,
  type BookDiscoverItem,
  type BookItem,
  type EreaderDevice,
  type QuotaGroup,
} from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import {
  DetailHost,
  bookRef,
  createDefaultDetailRegistry,
  type DetailHostState,
} from '../../detail';
import { DiscoverBookPosterCard } from '../../discover/DiscoverBookPosterCard';
import { BookRequestModal } from '../../components/media';
import { EreaderSendPanel, submitAddAndSendEreader } from '../renderers/EreaderSendPanel';
import {
  TitleActionsProvider,
  TitleToolRow,
  audiobookActionTarget,
  bookActionTarget,
  bookDiscoverActionTarget,
  booksAdapter,
  buildWindowToolRows,
  createTitleActionRegistry,
  type TitleActionContext,
} from '../index';

const ALL_BOOK_FEATURES = new Set<string>([
  FEATURE_IDS.books,
  FEATURE_IDS.audiobooks,
  FEATURE_IDS.ereaderDelivery,
  FEATURE_IDS.issues,
]);

const SAMPLE_BOOK: BookItem = {
  id: 42,
  title: 'Project Hail Mary',
  authors: ['Andy Weir'],
  summary: 'A lone astronaut must save Earth.',
  published: '2021-05-04',
  categories: ['Sci-Fi'],
  hasCover: true,
  formats: [
    { format: 'epub', mimeType: 'application/epub+zip' },
    { format: 'pdf', mimeType: 'application/pdf' },
  ],
};

const SAMPLE_SINGLE_FORMAT_BOOK: BookItem = {
  ...SAMPLE_BOOK,
  id: 43,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const SAMPLE_NO_FORMAT_BOOK: BookItem = {
  ...SAMPLE_BOOK,
  id: 44,
  formats: [],
};

const SAMPLE_AUDIOBOOK: AudiobookItem = {
  id: 'ab-1',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  seriesName: 'Hail Mary #1',
  description: 'A lone astronaut.',
  publishedYear: '2021',
  durationSeconds: 58200,
  numChapters: 30,
  addedAt: null,
  genres: ['Sci-Fi'],
  coverUrl: 'https://example.com/phm.jpg',
  downloadUrl: '/api/audiobooks/ab-1/download',
};

const SAMPLE_DISCOVER_BOOK: BookDiscoverItem = {
  id: 'hc-101',
  title: 'The Martian',
  authors: ['Andy Weir'],
  year: 2011,
  coverUrl: 'https://covers.example.com/martian.jpg',
  description: 'Stranded on Mars.',
  rating: 4.7,
  isbn: '9780804139021',
  seriesName: 'Mars Chronicles',
  seriesPosition: 1,
  provider: 'hardcover',
  genres: [],
};

const KINDLE_DEVICE: EreaderDevice = {
  id: 1,
  label: 'Kindle Paperwhite',
  email: 'kindle@example.com',
  isDefault: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const KOBO_DEVICE: EreaderDevice = {
  id: 2,
  label: 'Kobo Clara',
  email: 'kobo@example.com',
  isDefault: false,
  createdAt: '2026-01-02T00:00:00.000Z',
};

const BOOK_QUOTA_GROUPS: readonly QuotaGroup[] = [
  {
    integration: 'books',
    label: 'Books',
    source: 'local',
    icon: 'book',
    buckets: [
      {
        kind: 'ebook',
        label: 'Ebooks',
        bucket: { limit: 5, used: 2, remaining: 3, days: 7, restricted: false },
      },
      {
        kind: 'audiobook',
        label: 'Audiobooks',
        bucket: { limit: 3, used: 1, remaining: 2, days: 7, restricted: false },
      },
    ],
  },
];

function makeContext(overrides?: Partial<TitleActionContext>): TitleActionContext {
  const savedSet = new Set<string>();
  return {
    csrfToken: 'csrf-test',
    userId: 1,
    isAdmin: false,
    featureAvailable: (id) => ALL_BOOK_FEATURES.has(id),
    saved: {
      items: [],
      isSaved: (kind, id) => savedSet.has(`${kind}:${id}`),
      isBusy: () => false,
      toggle: vi.fn(async (req) => {
        const key = `${req.kind}:${req.itemId}`;
        if (savedSet.has(key)) savedSet.delete(key);
        else savedSet.add(key);
      }),
      remove: vi.fn(async () => undefined),
    },
    ereaders: {
      smtpConfigured: true,
      devices: [KINDLE_DEVICE],
      send: vi.fn(async () => ({
        ok: true as const,
        sentTo: 'kindle@example.com',
        deviceLabel: 'Kindle Paperwhite',
        format: 'epub' as const,
      })),
    },
    quotas: {
      groups: BOOK_QUOTA_GROUPS,
      get: (integration, kind) => {
        for (const group of BOOK_QUOTA_GROUPS) {
          if (group.integration !== integration) continue;
          const found = group.buckets.find((b) => b.kind === kind);
          if (found) {
            return {
              integration: group.integration,
              kind: found.kind,
              label: found.label,
              bucket: found.bucket,
            };
          }
        }
        return null;
      },
      refresh: vi.fn(async () => undefined),
    },
    issueProviders: [],
    titleLinks: EMPTY_TITLE_LINKS,
    watchlist: EMPTY_WATCHLIST,
    mediaBackend: null,
    openDetail: vi.fn(),
    navigate: vi.fn(),
    toast: {
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
    },
    openReportIssue: vi.fn(),
    ...overrides,
  };
}

describe('booksAdapter', () => {
  it('matches book and audiobook targets regardless of integration name', () => {
    expect(
      booksAdapter.matches({
        ...bookActionTarget(SAMPLE_BOOK),
        integration: 'custom-book-source',
      }),
    ).toBe(true);
    expect(
      booksAdapter.matches({
        ...audiobookActionTarget(SAMPLE_AUDIOBOOK),
        integration: 'custom-audio-source',
      }),
    ).toBe(true);
    expect(booksAdapter.matches(bookDiscoverActionTarget(SAMPLE_DISCOVER_BOOK))).toBe(true);
  });

  it('resolves save, multi-format download, and send-to-ereader for an owned book on the window surface', async () => {
    const ctx = makeContext();
    const target = bookActionTarget(SAMPLE_BOOK, { seriesName: 'Hail Mary' });

    const windowItems = booksAdapter.resolve(target, ctx).filter((i) =>
      i.surfaces.includes('window'),
    );
    const saveAction = windowItems.find((i) => i.id === 'save');
    expect(saveAction).toBeDefined();
    expect(saveAction?.active).toBe(false);
    await saveAction?.onRun?.();
    expect(ctx.saved.toggle).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'book', itemId: '42', title: 'Project Hail Mary' }),
    );

    const seriesAction = windowItems.find((i) => i.id === 'open-series');
    const authorAction = windowItems.find((i) => i.id === 'open-author');
    expect(seriesAction?.label).toBe('Series: Hail Mary');
    expect(seriesAction?.ariaLabel).toBe('Open series Hail Mary');
    await seriesAction?.onRun?.();
    expect(ctx.openDetail).toHaveBeenCalledWith({
      provider: 'book-series',
      kind: 'series',
      id: 'Hail Mary',
    });
    expect(ctx.navigate).not.toHaveBeenCalled();
    expect(authorAction?.label).toBe('More by Andy Weir');

    const downloadAction = windowItems.find((i) => i.id === 'download');
    expect(downloadAction?.availability.state).toBe('enabled');
    expect(downloadAction?.label).toBe('Download EPUB');
    expect(downloadAction?.href).toBeDefined();
    expect(downloadAction?.menuItems?.map((m) => m.label)).toEqual(['Download PDF']);

    const sendAction = windowItems.find((i) => i.id === 'send-to-ereader');
    expect(sendAction?.label).toBe('Send to e-Reader');
    expect(sendAction?.availability.state).toBe('enabled');
    await sendAction?.onRun?.();
    expect(ctx.ereaders.send).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ format: 'epub', deviceId: 1 }),
    );
  });

  it('shows disabled download with reason "Download unavailable" when no safe URL exists', () => {
    const ctx = makeContext();
    const noFormatItems = booksAdapter.resolve(bookActionTarget(SAMPLE_NO_FORMAT_BOOK), ctx);
    const bookDownload = noFormatItems.find((i) => i.id === 'download');
    expect(bookDownload?.availability).toEqual({
      state: 'disabled',
      reason: 'Download unavailable',
    });

    const unsafeAudioItems = booksAdapter.resolve(
      audiobookActionTarget({ ...SAMPLE_AUDIOBOOK, downloadUrl: 'javascript:alert(1)' }),
      ctx,
    );
    const audioDownload = unsafeAudioItems.find((i) => i.id === 'download');
    expect(audioDownload?.availability).toEqual({
      state: 'disabled',
      reason: 'Download unavailable',
    });
  });

  it('hides send-to-ereader when SMTP is not configured', () => {
    const ctx = makeContext({
      ereaders: {
        smtpConfigured: false,
        devices: [KINDLE_DEVICE],
        send: vi.fn(),
      },
    });
    const items = booksAdapter.resolve(bookActionTarget(SAMPLE_SINGLE_FORMAT_BOOK), ctx);
    expect(items.find((i) => i.id === 'send-to-ereader')).toBeUndefined();
  });

  it('renders Send to e-Reader with Send icon (never Mail) and never navigates when zero devices exist', () => {
    const navigate = vi.fn();
    const ctx = makeContext({
      navigate,
      ereaders: {
        smtpConfigured: true,
        devices: [],
        send: vi.fn(),
      },
    });
    const items = booksAdapter.resolve(bookActionTarget(SAMPLE_SINGLE_FORMAT_BOOK), ctx);
    const sendAction = items.find((i) => i.id === 'send-to-ereader');
    expect(sendAction?.label).toBe('Send to e-Reader');
    expect(sendAction?.icon).toBe(Send);
    expect(sendAction?.icon).not.toBe(Mail);
    expect(sendAction?.menuItems).toBeUndefined();
    sendAction?.onRun?.();
    expect(navigate).not.toHaveBeenCalled();

    // Zero-device inline panel renders Add your e-reader form with guide link
    const zeroPanelHtml = renderToStaticMarkup(
      <EreaderSendPanel
        book={{
          bookId: SAMPLE_SINGLE_FORMAT_BOOK.id,
          title: SAMPLE_SINGLE_FORMAT_BOOK.title,
          authors: SAMPLE_SINGLE_FORMAT_BOOK.authors,
          format: 'epub',
        }}
        ctx={ctx}
        panelId="ereader-panel-0"
        onClose={vi.fn()}
      />,
    );
    expect(zeroPanelHtml).toContain('Add your e-reader');
    expect(zeroPanelHtml).toContain('How do I set up my Kindle or Kobo?');
    expect(zeroPanelHtml).toContain('ereaderLabel');
    expect(zeroPanelHtml).toContain('ereaderEmail');
    expect(zeroPanelHtml).toContain('Save &amp; Send');
    expect(zeroPanelHtml).toContain('Cancel');
  });

  it('uses inline device picker instead of menu when multiple e-reader devices exist', () => {
    const ctx = makeContext({
      ereaders: {
        smtpConfigured: true,
        devices: [KINDLE_DEVICE, KOBO_DEVICE],
        send: vi.fn(async () => ({
          ok: true as const,
          sentTo: 'kobo@example.com',
          deviceLabel: 'Kobo Clara',
          format: 'epub' as const,
        })),
      },
    });
    const items = booksAdapter.resolve(bookActionTarget(SAMPLE_SINGLE_FORMAT_BOOK), ctx);
    const sendAction = items.find((i) => i.id === 'send-to-ereader');
    expect(sendAction?.label).toBe('Send to e-Reader');
    expect(sendAction?.icon).toBe(Send);
    expect(sendAction?.menuItems).toBeUndefined();

    // Multi-device inline panel lists devices with default preselected
    const multiPanelHtml = renderToStaticMarkup(
      <EreaderSendPanel
        book={{
          bookId: SAMPLE_SINGLE_FORMAT_BOOK.id,
          title: SAMPLE_SINGLE_FORMAT_BOOK.title,
          authors: SAMPLE_SINGLE_FORMAT_BOOK.authors,
          format: 'epub',
        }}
        ctx={ctx}
        panelId="ereader-panel-multi"
        onClose={vi.fn()}
      />,
    );
    expect(multiPanelHtml).toContain('Kindle Paperwhite');
    expect(multiPanelHtml).toContain('Kobo Clara');
    expect(multiPanelHtml).toContain('Default');
    expect(multiPanelHtml).toContain('checked=""');
  });

  it('zero-device panel saves device, reloads provider state, and sends the book with a toast', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ device: KINDLE_DEVICE }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const reload = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({
      ok: true as const,
      sentTo: KINDLE_DEVICE.email,
      deviceLabel: KINDLE_DEVICE.label,
      format: 'epub' as const,
    }));
    const toastSuccess = vi.fn();
    const onSentToEreader = vi.fn();

    try {
      const outcome = await submitAddAndSendEreader({
        label: 'Kindle Paperwhite',
        email: 'reader@kindle.com',
        isDefault: true,
        book: {
          bookId: SAMPLE_SINGLE_FORMAT_BOOK.id,
          title: SAMPLE_SINGLE_FORMAT_BOOK.title,
          authors: SAMPLE_SINGLE_FORMAT_BOOK.authors,
          format: 'epub',
          onSentToEreader,
        },
        ctx: {
          csrfToken: 'csrf-1',
          ereaders: {
            smtpConfigured: true,
            devices: [],
            reload,
            send,
          },
          toast: {
            success: toastSuccess,
            error: vi.fn(),
            info: vi.fn(),
          },
        },
      });

      expect(outcome).toEqual({ ok: true });
      expect(reload).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(SAMPLE_SINGLE_FORMAT_BOOK.id, {
        format: 'epub',
        deviceId: KINDLE_DEVICE.id,
        title: SAMPLE_SINGLE_FORMAT_BOOK.title,
        authors: SAMPLE_SINGLE_FORMAT_BOOK.authors,
      });
      expect(toastSuccess).toHaveBeenCalledWith(
        `Sent "${SAMPLE_SINGLE_FORMAT_BOOK.title}" to ${KINDLE_DEVICE.email} (EPUB).`,
      );
      expect(onSentToEreader).toHaveBeenCalledTimes(1);

      // Once reloaded with the new device, booksAdapter switches from panel to direct send
      const reloadedCtx = makeContext({
        ereaders: { smtpConfigured: true, devices: [KINDLE_DEVICE], send },
      });
      const reloadedItems = booksAdapter.resolve(
        bookActionTarget(SAMPLE_SINGLE_FORMAT_BOOK),
        reloadedCtx,
      );
      const directAction = reloadedItems.find((i) => i.id === 'send-to-ereader');
      expect(directAction?.onRun).toBeTypeOf('function');
      await directAction?.onRun?.();
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('collapses discovery book request formats into one split button and renders default quota badge', () => {
    const ctx = makeContext();
    const target = bookDiscoverActionTarget(SAMPLE_DISCOVER_BOOK, {
      canRequest: true,
      hasEbook: false,
      hasAudiobook: false,
    });
    const items = booksAdapter.resolve(target, ctx);
    const ebookReq = items.find((i) => i.id === 'request');
    const audioReq = items.find((i) => i.id === 'request-missing-format');
    expect(ebookReq?.label).toBe('Request eBook');
    expect(ebookReq?.quota).toEqual({ integration: 'books', kind: 'ebook' });
    expect(audioReq?.label).toBe('Request audiobook');
    expect(audioReq?.quota).toEqual({ integration: 'books', kind: 'audiobook' });

    const model = buildWindowToolRows(items, ctx);
    expect(model.request?.primary.label).toBe('Request eBook');
    expect(model.request?.menuItems.map((m) => m.label)).toEqual(['Request audiobook']);

    const registry = createTitleActionRegistry();
    registry.register(booksAdapter);
    const html = renderToStaticMarkup(
      <FeaturesProvider available={ALL_BOOK_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          registry={registry}
          initialQuotas={BOOK_QUOTA_GROUPS}
          skipFetch
        >
          <TitleToolRow target={target} />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );
    expect(html).toContain('Request eBook');
    expect(html).toContain('3/5 left');
    expect(html).toContain('aria-label="More request options"');
    expect(html).toContain('aria-haspopup="menu"');

    // When ebook is already owned, default becomes Request audiobook with no menu
    const audioOnlyTarget = bookDiscoverActionTarget(SAMPLE_DISCOVER_BOOK, {
      canRequest: true,
      hasEbook: true,
      hasAudiobook: false,
    });
    const audioOnlyModel = buildWindowToolRows(booksAdapter.resolve(audioOnlyTarget, ctx), ctx);
    expect(audioOnlyModel.request?.primary.label).toBe('Request audiobook');
    expect(audioOnlyModel.request?.menuItems).toHaveLength(0);

    // When both formats are owned, no request button renders
    const bothOwnedTarget = bookDiscoverActionTarget(SAMPLE_DISCOVER_BOOK, {
      canRequest: true,
      hasEbook: true,
      hasAudiobook: true,
    });
    expect(buildWindowToolRows(booksAdapter.resolve(bothOwnedTarget, ctx), ctx).request).toBeNull();
  });
});

describe('BookDetailModal opened via DetailHost', () => {
  it('renders Send to e-Reader when opened from Discover/Search via DetailHost', () => {
    const detailRegistry = createDefaultDetailRegistry();
    const entry = { ref: bookRef(SAMPLE_SINGLE_FORMAT_BOOK), extras: {} };
    const state: DetailHostState = {
      current: entry,
      stack: [entry],
      openDetail: vi.fn(),
      closeDetail: vi.fn(),
      closeAll: vi.fn(),
      replaceDetail: vi.fn(),
    };

    const html = renderToStaticMarkup(
      <FeaturesProvider available={ALL_BOOK_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          initialEreaders={{ smtpConfigured: true, devices: [KINDLE_DEVICE] }}
          skipFetch
        >
          <DetailHost
            registry={detailRegistry}
            state={state}
            csrfToken="csrf-1"
            isAdmin={false}
            onNavigate={vi.fn()}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    expect(html).toContain('Project Hail Mary');
    expect(html).toContain('Send to e-Reader');
    expect(html).toContain('Download EPUB');
    expect(html).toContain('data-action-surface="window"');
  });
});

describe('DiscoverBookPosterCard & BookRequestModal', () => {
  it('renders DiscoverBookPosterCard through ArtCard with StatusLed and no card tools or menu', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={ALL_BOOK_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          skipFetch
        >
          <DiscoverBookPosterCard
            book={SAMPLE_DISCOVER_BOOK}
            hasEbook={false}
            hasAudiobook={true}
            onOpen={vi.fn()}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    expect(html).toContain('The Martian');
    expect(html).toContain('Andy Weir');
    expect(html).toContain('data-art-zone="status"');
    expect(html).toContain('data-led-state="available"');
    expect(html).toContain('In audiobook library');
    expect(html).not.toContain('data-art-zone="tools"');
    expect(html).not.toContain('data-art-zone="menu"');
  });

  it('renders BookRequestModal with TitleToolRow', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={ALL_BOOK_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          initialQuotas={BOOK_QUOTA_GROUPS}
          skipFetch
        >
          <BookRequestModal
            book={SAMPLE_DISCOVER_BOOK}
            csrfToken="csrf-1"
            onClose={vi.fn()}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    expect(html).toContain('data-action-surface="window"');
    // The first render: the request key holds its place while the library is checked.
    expect(html).toContain('Checking library…');
    expect(html).toContain('3/5 left');
    expect(html).toContain('aria-label="More request options"');
  });
});
