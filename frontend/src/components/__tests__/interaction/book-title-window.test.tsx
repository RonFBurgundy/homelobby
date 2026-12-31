// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AudiobookItem, BookDiscoverItem, BookItem, ViewerRequest } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import { FeaturesProvider } from '../../../features';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../test/dom';
import { AudiobookDetailModal, BookDetailModal, BookRequestModal } from '../../media';
import { BookTitleWindow } from '../../media/BookTitleWindow';
import { BookTitleHeader } from '../../media/bookTitle/BookTitleHeader';

const EBOOK: BookItem = {
  id: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  published: '1965-08-01',
  summary: 'Arrakis.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const AUDIOBOOK: AudiobookItem = {
  id: 'ab-1',
  libraryId: 'lib-1',
  title: 'Dune',
  subtitle: null,
  authors: ['Frank Herbert'],
  narrators: ['Simon Vance'],
  seriesName: null,
  genres: [],
  publishedYear: '2007',
  description: 'Spice.',
  durationSeconds: 3600,
  numChapters: 4,
  coverUrl: '/api/audiobooks/ab-1/cover',
  addedAt: null,
  downloadUrl: '/api/audiobooks/ab-1/download',
};

const CATALOGUE: BookDiscoverItem = {
  id: 'hc-1',
  title: 'Dune',
  authors: ['Frank Herbert'],
  year: 1965,
  coverUrl: null,
  description: 'Arrakis.',
  rating: null,
  isbn: null,
  seriesName: null,
  seriesPosition: null,
  provider: 'hardcover',
  genres: [],
};

const OPEN_REQUEST: ViewerRequest = {
  id: 'book:9',
  sourceId: 'books',
  status: 'pending',
  canCancel: true,
  cancelRemovesRecordOnly: false,
  requestedByViewer: true,
};

const REQUEST_RECORD = {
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
  canCancel: true,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

interface Match {
  readonly format: string;
  readonly sourceId: string;
  readonly externalId: string;
}

const EBOOK_MATCH: Match = { format: 'ebook', sourceId: 'calibre-web', externalId: '7' };

/** The fake server: a library index, its items, and the viewer's open requests by kind. */
function fakeServer(options: {
  readonly matches?: readonly Match[];
  readonly requests?: Partial<Record<'ebook' | 'audiobook', ViewerRequest>>;
  readonly routes?: FetchRoutes;
}) {
  const requests = { ...options.requests };
  const detail = (kind: 'ebook' | 'audiobook') => () => ({
    viewerRequest: requests[kind] ?? null,
  });
  const routes: FetchRoutes = {
    'POST /api/library/formats': {
      results: {},
      itemResults: [],
      itemMatches: [options.matches ?? []],
      indexedAt: {},
    },
    'GET /api/library/items/calibre-web/7': {
      format: 'ebook',
      sourceId: 'calibre-web',
      item: EBOOK,
    },
    'DELETE /api/requests/item/books/book%3A9': () => {
      delete requests.audiobook;
      return { ok: true };
    },
    ...options.routes,
  };
  // The kind is the last query parameter, so match it by the exact URL.
  for (const kind of ['ebook', 'audiobook'] as const) {
    const author = 'author=Frank+Herbert';
    routes[`GET /api/requests/books/detail?title=Dune&${author}&kind=${kind}`] = detail(kind);
    routes[`GET /api/requests/books/detail?externalId=hc-1&title=Dune&${author}&kind=${kind}`] =
      detail(kind);
  }
  return stubFetch(routes);
}

function renderWindow(node: JSX.Element) {
  return renderWithProviders(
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
    </FeaturesProvider>,
  );
}

const noop = (): void => undefined;

/** Cancel sits in the menu of the format's "requested" key. */
async function findCancelItem(user: UserEvent): Promise<HTMLElement> {
  await screen.findByRole('button', { name: 'Audiobook requested' });
  await user.click(screen.getByRole('button', { name: 'More request options' }));
  return screen.findByRole('menuitem', { name: 'Cancel request' });
}

const ENTRY_POINTS: ReadonlyArray<{ readonly name: string; readonly node: JSX.Element }> = [
  {
    name: 'recent-request card',
    node: (
      <BookRequestModal
        book={CATALOGUE}
        csrfToken="csrf-1"
        onClose={noop}
        existingRequest={{
          kind: 'audiobook',
          status: 'pending',
          requestId: 'book:9',
          sourceId: 'books',
          canCancel: true,
        }}
      />
    ),
  },
  {
    name: 'discover card',
    node: <BookRequestModal book={CATALOGUE} csrfToken="csrf-1" onClose={noop} />,
  },
  {
    name: 'library card',
    node: <BookDetailModal book={EBOOK} csrfToken="csrf-1" onClose={noop} />,
  },
];

describe('one book window', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(ENTRY_POINTS)(
    '$name: same title, library actions and request chip',
    async ({ node }) => {
      fakeServer({ matches: [EBOOK_MATCH], requests: { audiobook: OPEN_REQUEST } });
      const { user } = renderWindow(node);

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByRole('heading', { level: 4, name: 'Dune' })).toBeTruthy();
      expect(
        (await screen.findAllByRole('link', { name: 'Download Dune (EPUB)' })).length,
      ).toBeGreaterThan(0);
      expect(await screen.findByText('Pending')).toBeTruthy();
      expect(await findCancelItem(user)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'View request' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Open in library' })).toBeNull();
    },
  );

  it.each(ENTRY_POINTS)(
    '$name: series badge and series key come from the library copy',
    async ({ node }) => {
      const inSeries: BookItem = { ...EBOOK, seriesName: 'Children of Time', seriesPosition: 1 };
      fakeServer({
        matches: [EBOOK_MATCH],
        routes: {
          'GET /api/library/items/calibre-web/7': {
            format: 'ebook',
            sourceId: 'calibre-web',
            item: inSeries,
          },
        },
      });
      // The library card is opened with the list's own, equally enriched, book.
      renderWindow(
        node.type === BookDetailModal ? (
          <BookDetailModal book={inSeries} csrfToken="csrf-1" onClose={noop} />
        ) : (
          node
        ),
      );

      expect(await screen.findByText('Children of Time #1')).toBeTruthy();
      expect(
        await screen.findByRole('button', { name: 'Browse series Children of Time' }),
      ).toBeTruthy();
    },
  );

  it('takes the series from an audiobook copy when nothing else has one', async () => {
    fakeServer({
      matches: [{ format: 'audiobook', sourceId: 'audiobookshelf', externalId: 'ab-1' }],
      routes: {
        'GET /api/library/items/audiobookshelf/ab-1': {
          format: 'audiobook',
          sourceId: 'audiobookshelf',
          item: { ...AUDIOBOOK, seriesName: 'Dune Saga #2' },
        },
      },
    });
    renderWindow(<BookRequestModal book={CATALOGUE} csrfToken="csrf-1" onClose={noop} />);

    expect(await screen.findByText('Dune Saga #2')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Browse series Dune Saga' })).toBeTruthy();
  });

  it('prefers the catalogue series over the library copy series', async () => {
    fakeServer({
      matches: [EBOOK_MATCH],
      routes: {
        'GET /api/library/items/calibre-web/7': {
          format: 'ebook',
          sourceId: 'calibre-web',
          item: { ...EBOOK, seriesName: 'Copy Series', seriesPosition: 9 },
        },
      },
    });
    renderWindow(
      <BookRequestModal
        book={{ ...CATALOGUE, seriesName: 'Catalogue Series', seriesPosition: 3 }}
        csrfToken="csrf-1"
        onClose={noop}
      />,
    );

    expect(
      (await screen.findAllByRole('link', { name: 'Download Dune (EPUB)' })).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('Catalogue Series #3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse series Catalogue Series' })).toBeTruthy();
    expect(screen.queryByText('Copy Series #9')).toBeNull();
  });

  it('shows the opener series title with the position of the matching copy', async () => {
    fakeServer({});
    renderWindow(
      <BookDetailModal
        book={{ ...EBOOK, seriesName: 'Dune', seriesPosition: 1 }}
        csrfToken="csrf-1"
        onClose={noop}
        seriesTitle="Dune"
      />,
    );

    expect(await screen.findByText('Dune #1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse series Dune' })).toBeTruthy();
  });

  it('shows only server matches, never the first result of a title search', async () => {
    const { calls } = fakeServer({
      matches: [],
      routes: {
        'GET /api/books': { configured: true, books: [{ ...EBOOK, title: 'Dune Messiah' }] },
      },
    });
    renderWindow(<BookRequestModal book={CATALOGUE} csrfToken="csrf-1" onClose={noop} />);

    expect(await screen.findByRole('button', { name: 'Request eBook' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Formats' })).toBeNull();
    expect(calls.some((c) => c.path === '/api/books' || c.path === '/api/audiobooks')).toBe(false);
    const lookup = calls.find((c) => c.path === '/api/library/formats')!;
    expect(JSON.parse(String(lookup.init?.body))).toEqual({
      items: [{ title: 'Dune', authors: ['Frank Herbert'] }],
    });
  });

  it('library window cancels the open audiobook request in two taps', async () => {
    const { calls } = fakeServer({ requests: { audiobook: OPEN_REQUEST } });
    const { user } = renderWindow(
      <BookDetailModal book={EBOOK} csrfToken="csrf-1" onClose={noop} />,
    );

    await user.click(await findCancelItem(user));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(screen.queryByRole('button', { name: 'View request' })).toBeNull();

    await user.click(screen.getByRole('menuitem', { name: /are you sure/i }));

    await waitFor(() => {
      expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual([
        '/api/requests/item/books/book%3A9',
      ]);
    });
    expect(await screen.findByRole('button', { name: 'Request audiobook' })).toBeTruthy();
    expect(screen.queryByText('Pending')).toBeNull();
  });

  it.each([
    { name: 'success', fail: false },
    { name: '409 already_requested', fail: true },
  ])('library window requests the missing format once ($name)', async ({ fail }) => {
    let finish: () => void = noop;
    const held = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const { calls } = fakeServer({
      routes: {
        'GET /api/account/summary': { user: null, quotas: [], integrations: {} },
        'POST /api/requests/books': async () => {
          await held;
          return fail
            ? new Response(
                JSON.stringify({ code: 'already_requested', error: 'Already requested' }),
                { status: 409 },
              )
            : { request: REQUEST_RECORD };
        },
      },
    });
    const { user } = renderWindow(
      <BookDetailModal book={EBOOK} csrfToken="csrf-1" onClose={noop} />,
    );

    const button = await screen.findByRole('button', { name: 'Request audiobook' });
    await user.click(button);
    await user.click(button);
    finish();

    const requested = (await screen.findByRole('button', {
      name: 'Audiobook requested',
    })) as HTMLButtonElement;
    expect(requested.disabled).toBe(true);
    expect(
      calls.filter((c) => c.method === 'POST' && c.path === '/api/requests/books'),
    ).toHaveLength(1);
  });

  it('renders a second ebook library the server matched', async () => {
    fakeServer({
      matches: [EBOOK_MATCH, { format: 'ebook', sourceId: 'fake-ebooks', externalId: '99' }],
      routes: {
        'GET /api/library/items/fake-ebooks/99': {
          format: 'ebook',
          sourceId: 'fake-ebooks',
          item: { ...EBOOK, id: 99 },
        },
      },
    });
    renderWindow(<BookDetailModal book={EBOOK} csrfToken="csrf-1" onClose={noop} />);

    await waitFor(() => {
      expect(screen.getByRole('dialog').querySelectorAll('[data-library-format="ebook"]')).toHaveLength(2);
    });
  });

  it('shows the audiobook extras once an audiobook copy is found', async () => {
    fakeServer({
      matches: [{ format: 'audiobook', sourceId: 'audiobookshelf', externalId: 'ab-1' }],
      routes: {
        'GET /api/library/items/audiobookshelf/ab-1': {
          format: 'audiobook',
          sourceId: 'audiobookshelf',
          item: AUDIOBOOK,
        },
      },
    });
    renderWindow(<BookRequestModal book={CATALOGUE} csrfToken="csrf-1" onClose={noop} />);

    expect(await screen.findByRole('button', { name: 'Open Simon Vance' })).toBeTruthy();
    expect(screen.getByText('4 chapters')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save audiobook' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Request audiobook' })).toBeNull();
  });

  it('a library audiobook window keeps its narrators and offers the missing ebook', async () => {
    fakeServer({});
    renderWindow(<AudiobookDetailModal item={AUDIOBOOK} csrfToken="csrf-1" onClose={noop} />);

    expect(screen.getByRole('button', { name: 'Open Simon Vance' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Request ebook' })).toBeTruthy();
  });

  it('opens the person pages from the window header', async () => {
    const openDetail = vi.fn();
    const { user } = renderWindow(
      <BookTitleHeader
        title="Dune"
        authors={['Frank Herbert']}
        catalogue={null}
        ebook={null}
        audiobook={AUDIOBOOK}
        audiobookSeed
        openDetail={openDetail}
        statusChips={null}
        actions={null}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Open Frank Herbert' }));
    await user.click(screen.getByRole('button', { name: 'Open Simon Vance' }));

    expect(openDetail.mock.calls.map(([ref]) => [ref.kind, ref.id])).toEqual([
      ['book-authors', expect.stringContaining('Frank')],
      ['audiobook-narrators', expect.stringContaining('Simon')],
    ]);
  });

  it('sends the typed note with a catalogue request', async () => {
    const { calls } = fakeServer({
      routes: {
        'GET /api/account/summary': { user: null, quotas: [], integrations: {} },
        'POST /api/requests/books': { request: { ...REQUEST_RECORD, kind: 'ebook' } },
      },
    });
    const { user } = renderWindow(
      <BookTitleWindow
        seed={{ type: 'catalogue', book: CATALOGUE }}
        csrfToken="csrf-1"
        onClose={noop}
      />,
    );

    await user.type(screen.getByLabelText('Request Note (Optional)'), 'first edition');
    await user.click(await screen.findByRole('button', { name: 'Request eBook' }));

    await waitFor(() => {
      const post = calls.find((c) => c.method === 'POST' && c.path === '/api/requests/books')!;
      expect(JSON.parse(String(post.init?.body))).toMatchObject({
        kind: 'ebook',
        externalId: 'hc-1',
        note: 'first edition',
      });
    });
  });
});
