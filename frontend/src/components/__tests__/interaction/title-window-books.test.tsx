// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookItem,
  IssueProviderInfo,
  SavedItem,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import { FeaturesProvider } from '../../../features';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { AudiobookDetailModal, BookDetailModal, BookRequestModal } from '../../media';

const BOOKS_ISSUE_PROVIDER: IssueProviderInfo = {
  id: 'books',
  label: 'Books',
  domain: 'books',
  capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
  issueTypes: [
    { id: 'corrupt_file', label: 'Corrupt file' },
    { id: 'wrong_book', label: 'Wrong book' },
  ],
  detailFields: [],
  maxMessageLength: 300,
};

const SAMPLE_BOOK: BookItem = {
  id: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  published: '1965-08-01',
  summary: 'Arrakis.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const SAMPLE_AUDIOBOOK: AudiobookItem = {
  id: 'ab-1',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  seriesName: null,
  genres: ['Sci-Fi'],
  publishedYear: '2021',
  description: 'Space rescue.',
  durationSeconds: 3600,
  numChapters: 12,
  coverUrl: '/api/audiobooks/ab-1/cover',
  addedAt: '2026-01-10T00:00:00.000Z',
  downloadUrl: '/api/audiobooks/ab-1/download',
};

const SAMPLE_DISCOVER_BOOK: BookDiscoverItem = {
  id: 'hc-42',
  title: 'Project Hail Mary',
  authors: ['Andy Weir'],
  year: 2021,
  coverUrl: null,
  description: 'Space rescue.',
  rating: 4.8,
  isbn: '9780593135204',
  seriesName: 'Hail Mary',
  seriesPosition: 1,
  provider: 'hardcover',
};

function renderBookModal(options: {
  readonly navigate?: (route: string) => void;
  readonly smtpConfigured?: boolean;
  readonly initialSavedItems?: readonly SavedItem[];
  readonly hasAudiobook?: boolean;
} = {}) {
  const navigate = options.navigate ?? vi.fn();
  const result = renderWithProviders(
    <FeaturesProvider available={new Set(['books', 'audiobooks', 'ereader_delivery', 'issues'])}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={navigate}
        initialIssueProviders={[BOOKS_ISSUE_PROVIDER]}
        initialEreaders={{
          smtpConfigured: options.smtpConfigured ?? false,
          devices: [],
        }}
        initialSavedItems={options.initialSavedItems ?? []}
        initialQuotas={[]}
        skipFetch
      >
        <BookDetailModal
          book={SAMPLE_BOOK}
          onClose={vi.fn()}
          csrfToken="csrf-1"
          hasAudiobook={options.hasAudiobook ?? false}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
  return { ...result, navigate };
}

function renderAudiobookModal() {
  return renderWithProviders(
    <FeaturesProvider available={new Set(['books', 'audiobooks', 'issues'])}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialIssueProviders={[BOOKS_ISSUE_PROVIDER]}
        initialSavedItems={[]}
        initialQuotas={[]}
        skipFetch
      >
        <AudiobookDetailModal
          item={SAMPLE_AUDIOBOOK}
          onClose={vi.fn()}
          csrfToken="csrf-1"
          hasEbook={false}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

function renderDiscoverBookModal(options: {
  readonly hasEbook?: boolean;
  readonly hasAudiobook?: boolean;
} = {}) {
  return renderWithProviders(
    <FeaturesProvider available={new Set(['books', 'audiobooks', 'issues'])}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialIssueProviders={[BOOKS_ISSUE_PROVIDER]}
        initialSavedItems={[]}
        initialQuotas={[]}
        skipFetch
      >
        <BookRequestModal
          book={SAMPLE_DISCOVER_BOOK}
          csrfToken="csrf-1"
          hasEbook={options.hasEbook ?? false}
          hasAudiobook={options.hasAudiobook ?? false}
          onClose={vi.fn()}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

describe('BookDetailModal and AudiobookDetailModal interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Download link points at the book file URL (ebook and audiobook)', () => {
    const { unmount } = renderBookModal();

    const ebookLinks = screen.getAllByRole('link', { name: 'Download Dune (EPUB)' });
    expect(ebookLinks.length).toBeGreaterThan(0);
    for (const link of ebookLinks) {
      expect(link.getAttribute('href')).toBe(
        '/api/books/7/download/epub?title=Dune&authors=Frank+Herbert',
      );
    }

    unmount();

    renderAudiobookModal();
    const audioLinks = screen.getAllByRole('link', { name: 'Download Project Hail Mary' });
    expect(audioLinks.length).toBeGreaterThan(0);
    for (const link of audioLinks) {
      expect(link.getAttribute('href')).toBe('/api/audiobooks/ab-1/download');
    }
  });

  it('Send to e-reader with no device opens the inline add panel with no navigation', async () => {
    const navigate = vi.fn();
    const { user } = renderBookModal({ smtpConfigured: true, navigate });

    const dialog = screen.getByRole('dialog');
    const toolRow = dialog.querySelector('[data-action-surface="window"]') as HTMLElement;
    expect(toolRow).toBeTruthy();

    await user.click(within(toolRow).getByRole('button', { name: 'Send Dune to e-Reader' }));

    const addPanel = await screen.findByRole('region', { name: 'Add your e-reader' });
    expect(within(addPanel).getByPlaceholderText('e.g. Paperwhite, Kobo Clara')).toBeTruthy();
    expect(within(addPanel).getByPlaceholderText('name@kindle.com')).toBeTruthy();
    expect(within(addPanel).getByRole('button', { name: 'Save & Send' })).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('Save book toggles the bookmark (PUT then DELETE)', async () => {
    const savedRecord: SavedItem = {
      kind: 'book',
      itemId: '7',
      title: 'Dune',
      authors: ['Frank Herbert'],
      coverUrl: null,
      savedAt: '2026-01-01T00:00:00.000Z',
    };
    const { calls } = stubFetch({
      'PUT /api/saved': { items: [savedRecord] },
      'DELETE /api/saved/book/7': { items: [] },
    });

    const { user } = renderBookModal();

    await user.click(screen.getByRole('button', { name: 'Save book' }));

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'PUT' && c.path === '/api/saved')).toBe(true);
    });
    const putCall = calls.find((c) => c.method === 'PUT' && c.path === '/api/saved')!;
    expect(JSON.parse(String(putCall.init?.body))).toEqual({
      kind: 'book',
      itemId: '7',
      title: 'Dune',
      authors: ['Frank Herbert'],
      coverUrl: null,
    });

    const unsaveBtn = await screen.findByRole('button', { name: 'Remove from saved' });
    await user.click(unsaveBtn);

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/saved/book/7')).toBe(
        true,
      );
    });
    expect(await screen.findByRole('button', { name: 'Save book' })).toBeTruthy();
  });

  it('Report issue opens the report modal for book and audiobook', async () => {
    const { user, unmount } = renderBookModal();

    await user.click(screen.getByRole('button', { name: 'Report issue' }));

    const dialogs = await screen.findAllByRole('dialog');
    const reportDialog = dialogs.find((d) => within(d).queryByText('Report issue') !== null);
    expect(reportDialog).toBeTruthy();
    expect(within(reportDialog!).getByText('Dune')).toBeTruthy();

    unmount();

    const { user: audioUser } = renderAudiobookModal();
    await audioUser.click(screen.getByRole('button', { name: 'Report issue' }));

    const audioDialogs = await screen.findAllByRole('dialog');
    const audioReportDialog = audioDialogs.find(
      (d) => within(d).queryByText('Report issue') !== null,
    );
    expect(audioReportDialog).toBeTruthy();
    expect(within(audioReportDialog!).getByText('Project Hail Mary')).toBeTruthy();
  });

  it('Request audiobook (for a library ebook) POSTs a book request', async () => {
    const { calls } = stubFetch({
      'GET /api/account/summary': {
        user: {
          id: 1,
          plexId: null,
          username: 'alice',
          email: null,
          thumb: null,
          role: 'user',
        },
        quotas: [],
        integrations: {},
      },
      'POST /api/requests/books': {
        request: {
          id: 55,
          userId: 1,
          username: 'alice',
          kind: 'audiobook',
          externalId: null,
          title: 'Dune',
          authors: ['Frank Herbert'],
          publishYear: 1965,
          isbn: null,
          coverUrl: null,
          status: 'pending',
          note: '',
          download: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      },
    });

    const { user } = renderBookModal({ hasAudiobook: false });

    await user.click(screen.getByRole('button', { name: 'Request audiobook' }));

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.path === '/api/requests/books')).toBe(
        true,
      );
    });
    const postCalls = calls.filter((c) => c.method === 'POST' && c.path === '/api/requests/books');
    expect(postCalls).toHaveLength(1);
    const postCall = postCalls[0]!;
    expect(postCall.method).toBe('POST');
    expect(postCall.path).toBe('/api/requests/books');
    expect(JSON.parse(String(postCall.init?.body))).toEqual({
      kind: 'audiobook',
      externalId: null,
      title: 'Dune',
      authors: ['Frank Herbert'],
      publishYear: 1965,
      isbn: null,
      coverUrl: null,
      provider: null,
      seriesName: null,
      seriesPosition: null,
      sourceUrl: null,
      note: '',
    });

    expect(await screen.findByText('Audiobook request submitted.')).toBeTruthy();
    const requestedBtn = screen.getByRole('button', {
      name: 'Audiobook requested',
    }) as HTMLButtonElement;
    expect(requestedBtn.disabled).toBe(true);
  });

  it('discover book window shows both Request eBook and Request audiobook when neither is owned', async () => {
    const { user } = renderDiscoverBookModal({ hasEbook: false, hasAudiobook: false });

    expect(screen.getByRole('button', { name: 'Request eBook' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'More request options' }));
    expect(await screen.findByRole('menuitem', { name: 'Request audiobook' })).toBeTruthy();
  });

  it('discover book window hides the request button for any already-owned format', () => {
    stubFetch({
      'GET /api/books': { configured: true, books: [], total: 0 },
      'GET /api/audiobooks': { configured: true, items: [], total: 0 },
    });

    const { unmount: unmountEbookOwned } = renderDiscoverBookModal({
      hasEbook: true,
      hasAudiobook: false,
    });
    expect(screen.queryByRole('button', { name: 'Request eBook' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More request options' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Request audiobook' })).toBeTruthy();
    unmountEbookOwned();

    const { unmount: unmountAudioOwned } = renderDiscoverBookModal({
      hasEbook: false,
      hasAudiobook: true,
    });
    expect(screen.queryByRole('button', { name: 'Request audiobook' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More request options' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Request eBook' })).toBeTruthy();
    unmountAudioOwned();

    renderDiscoverBookModal({ hasEbook: true, hasAudiobook: true });
    expect(screen.queryByRole('button', { name: 'Request eBook' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Request audiobook' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More request options' })).toBeNull();
  });

  it('Save audiobook toggles the bookmark (PUT then DELETE)', async () => {
    const savedRecord: SavedItem = {
      kind: 'audiobook',
      itemId: 'ab-1',
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
      coverUrl: '/api/audiobooks/ab-1/cover',
      savedAt: '2026-01-01T00:00:00.000Z',
    };
    const { calls } = stubFetch({
      'PUT /api/saved': { items: [savedRecord] },
      'DELETE /api/saved/audiobook/ab-1': { items: [] },
    });

    const { user } = renderAudiobookModal();

    await user.click(screen.getByRole('button', { name: 'Save audiobook' }));

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'PUT' && c.path === '/api/saved')).toBe(true);
    });
    const putCall = calls.find((c) => c.method === 'PUT' && c.path === '/api/saved')!;
    expect(JSON.parse(String(putCall.init?.body))).toEqual({
      kind: 'audiobook',
      itemId: 'ab-1',
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
      coverUrl: '/api/audiobooks/ab-1/cover',
    });

    const unsaveBtn = await screen.findByRole('button', { name: 'Remove from saved' });
    await user.click(unsaveBtn);

    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'DELETE' && c.path === '/api/saved/audiobook/ab-1'),
      ).toBe(true);
    });
    expect(await screen.findByRole('button', { name: 'Save audiobook' })).toBeTruthy();
  });
});

function inWindowProviders(node: JSX.Element): JSX.Element {
  return (
    <FeaturesProvider available={new Set(['books', 'audiobooks'])}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialSavedItems={[]}
        initialQuotas={[]}
        skipFetch
      >
        {node}
      </TitleActionsProvider>
    </FeaturesProvider>
  );
}

/** The window's action buttons in order, by slot: a slot's label may change, its place may not. */
function actionSlots(): string[] {
  const row = screen.getByRole('dialog').querySelector('[data-action-surface="window"]');
  return Array.from(row?.querySelectorAll('button, a') ?? []).map((el) =>
    (el.getAttribute('aria-label') ?? '').replace(
      /^(Checking library…|Request audiobook|Request ebook|Request eBook)$/,
      'request slot',
    ),
  );
}

describe('book window buttons while the library lookup is pending', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const discover = (ebookPending: boolean, audiobookPending: boolean): JSX.Element =>
    inWindowProviders(
      <BookRequestModal
        book={SAMPLE_DISCOVER_BOOK}
        csrfToken="csrf-1"
        ebookLookupPending={ebookPending}
        audiobookLookupPending={audiobookPending}
        onClose={vi.fn()}
      />,
    );

  it('keeps the request menu open and the button order when the lookup answers', async () => {
    const { user, rerender } = renderWithProviders(discover(false, true));
    const before = actionSlots();

    await user.click(screen.getByRole('button', { name: 'More request options' }));
    const checking = await screen.findByRole('menuitem', { name: 'Checking library…' });
    expect((checking as HTMLButtonElement).disabled).toBe(true);

    rerender(discover(false, false));

    const item = screen.getByRole('menuitem', { name: 'Request audiobook' });
    expect((item as HTMLButtonElement).disabled).toBe(false);
    expect(actionSlots()).toEqual(before);
  });

  it('holds the main button slot when the second format answers first', () => {
    const { rerender } = renderWithProviders(discover(true, true));
    const before = actionSlots();

    rerender(discover(true, false));
    expect(actionSlots()).toEqual(before);
    const main = screen.getByRole('button', { name: 'Checking library…' }) as HTMLButtonElement;
    expect(main.disabled).toBe(true);
    expect(main.getAttribute('aria-busy')).toBe('true');

    rerender(discover(false, false));
    expect(actionSlots()).toEqual(before);
    expect(screen.getByRole('button', { name: 'Request eBook' })).toBeTruthy();
  });

  it.each([
    {
      name: 'library ebook',
      request: 'Request audiobook',
      window: (pending: boolean) => (
        <BookDetailModal
          book={SAMPLE_BOOK}
          onClose={vi.fn()}
          csrfToken="csrf-1"
          audiobookLookupPending={pending}
        />
      ),
    },
    {
      name: 'library audiobook',
      request: 'Request ebook',
      window: (pending: boolean) => (
        <AudiobookDetailModal
          item={SAMPLE_AUDIOBOOK}
          onClose={vi.fn()}
          csrfToken="csrf-1"
          ebookLookupPending={pending}
        />
      ),
    },
  ])('$name: the missing-format button has its place from the first render', (c) => {
    const { rerender } = renderWithProviders(inWindowProviders(c.window(true)));
    const before = actionSlots();
    const checking = screen.getByRole('button', { name: 'Checking library…' }) as HTMLButtonElement;
    expect(checking.disabled).toBe(true);

    rerender(inWindowProviders(c.window(false)));

    expect(actionSlots()).toEqual(before);
    expect((screen.getByRole('button', { name: c.request }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
});
