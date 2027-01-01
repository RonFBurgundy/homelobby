// @vitest-environment happy-dom
import { screen, waitFor, within } from '@testing-library/react';
import { BookOpen, Download, Heart } from 'lucide-react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComicBook, ComicItem } from '@homelobby/shared';
import {
  ActionControl,
  SplitActionButton,
  actionToMenuItem,
  buildWindowToolRows,
  type ActionControlProps,
} from '../../../../actions/renderers/actionHelpers';
import type { QuotaLookup, TitleActionContext, TitleActionItem } from '../../../../actions/types';
import { requestVoid, mutationHeaders } from '../../../../services/http';
import { errorResponse, renderWithProviders, stubFetch, type FetchCall } from '../../../../test/dom';
import { ComicFormatSection } from '../../../media/libraryFormats/ComicFormatSection';
import { FormatRow } from '../../../media/libraryFormats/FormatRow';
import { OverflowMenu } from '../../../ui/OverflowMenu';
import { useToast } from '../../../ui/Toast';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('FormatRow', () => {
  function Row({ onToggle, disabled }: { readonly onToggle: () => void; readonly disabled?: boolean }) {
    const [saved, setSaved] = useState(false);
    return (
      <FormatRow
        label="Ebook"
        icon={BookOpen}
        saveLabel="Save"
        save={{
          saved,
          disabled,
          onToggle: () => {
            onToggle();
            setSaved((value) => !value);
          },
        }}
      >
        <span>actions</span>
      </FormatRow>
    );
  }

  it('toggles save both ways with no confirm step', async () => {
    const onToggle = vi.fn();
    const { user } = renderWithProviders(<Row onToggle={onToggle} />);
    await user.click(screen.getByRole('button', { name: 'Save', pressed: false }));
    await user.click(screen.getByRole('button', { name: 'Saved', pressed: true }));
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Save', pressed: false })).toBeTruthy();
  });

  it('blocks a disabled save toggle', async () => {
    const onToggle = vi.fn();
    const { user } = renderWithProviders(<Row onToggle={onToggle} disabled />);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onToggle).not.toHaveBeenCalled();
  });
});

function comicBook(n: number, over: Partial<ComicBook> = {}): ComicBook {
  return {
    id: `book-${n}`,
    title: `Saga ${n}`,
    number: String(n),
    pageCount: 24,
    sizeBytes: 9_000_000,
    fileType: 'CBZ',
    coverUrl: null,
    downloadUrl: `/api/comics/komga/books/book-${n}/download`,
    ...over,
  };
}

function comic(books: readonly ComicBook[], totalBooks = books.length): ComicItem {
  return {
    sourceId: 'komga',
    id: 'series-1',
    libraryId: 'lib-1',
    title: 'Saga',
    summary: null,
    publisher: null,
    status: null,
    genres: [],
    authors: [],
    bookCount: totalBooks,
    coverUrl: null,
    books: [...books],
    totalBooks,
  };
}

/** Records the click and stops happy-dom from following the link. */
function followBlocked() {
  return vi.fn(() => {
    window.event?.preventDefault();
  });
}

describe('ComicFormatSection', () => {
  it('downloads a single book directly and toggles save', async () => {
    const onDownloadClick = followBlocked();
    const onToggle = vi.fn();
    const { user } = renderWithProviders(
      <ComicFormatSection
        item={comic([comicBook(1)])}
        ctx={{ csrfToken: 'csrf-1', onDownloadClick, save: { saved: false, onToggle } }}
      />,
    );
    const link = screen.getByRole('link', { name: 'Download' });
    expect(link.getAttribute('href')).toBe('/api/comics/komga/books/book-1/download');
    expect(link.hasAttribute('download')).toBe(true);
    await user.click(link);
    expect(onDownloadClick).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('expands a series, downloads a book and collapses again', async () => {
    const onDownloadClick = followBlocked();
    const { user } = renderWithProviders(
      <ComicFormatSection
        item={comic([comicBook(1), comicBook(2, { downloadUrl: 'javascript:alert(1)' })], 5)}
        ctx={{ csrfToken: 'csrf-1', onDownloadClick }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Show books', expanded: false }));
    const list = within(screen.getByRole('list', { name: 'Comic books' }));
    const link = list.getByRole('link', { name: 'Download Saga 1' });
    expect(link.getAttribute('href')).toBe('/api/comics/komga/books/book-1/download');
    await user.click(link);
    expect(onDownloadClick).toHaveBeenCalledTimes(1);
    expect(list.getByText('Unavailable')).toBeTruthy();
    expect(list.getByText(/Showing the first 2 books/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Hide books', expanded: true }));
    expect(screen.queryByRole('list', { name: 'Comic books' })).toBeNull();
  });

  it('offers no link for an unsafe single download and nothing for an empty series', () => {
    renderWithProviders(
      <ComicFormatSection item={comic([comicBook(1, { downloadUrl: '//evil' })])} ctx={{ csrfToken: null }} />,
    );
    expect(screen.getByText('Unavailable')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    renderWithProviders(<ComicFormatSection item={comic([])} ctx={{ csrfToken: null }} />);
    expect(screen.getByText('0 books')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

function action(over: Partial<TitleActionItem> = {}): TitleActionItem {
  return {
    id: 'request',
    label: 'Request',
    icon: Heart,
    availability: { state: 'enabled' },
    surfaces: ['window'],
    priority: 10,
    ...over,
  };
}

function post(path: string): () => Promise<void> {
  return () => requestVoid(path, { method: 'POST', headers: mutationHeaders('csrf-1', false) });
}

function sent(calls: readonly FetchCall[]): string[] {
  return calls.map((call) => {
    const csrf = new Headers(call.init?.headers).get('x-csrf-token');
    return `${call.method} ${call.path} ${csrf ?? 'no-csrf'}`;
  });
}

type ControlShape = Pick<ActionControlProps, 'compact' | 'iconOnly' | 'showLabelAlways' | 'iconSize'>;

function Control({ item, ...shape }: ControlShape & { readonly item: TitleActionItem }): JSX.Element {
  const toast = useToast();
  return <ActionControl item={item} ctx={{ toast }} {...shape} />;
}

const SHAPES: ReadonlyArray<readonly [string, ControlShape]> = [
  ['icon only', { iconOnly: true, iconSize: 'md' }],
  ['always labelled', { showLabelAlways: true }],
  ['compact', { compact: true }],
];

const SUB_ROUTES = { 'POST /api/sub': { ok: true }, 'POST /api/main': { ok: true } };

describe.each(SHAPES)('ActionControl (%s)', (_name, shape) => {
  it('runs a plain action once', async () => {
    const { calls } = stubFetch(SUB_ROUTES);
    const { user } = renderWithProviders(<Control {...shape} item={action({ onRun: post('/api/main') })} />);
    await user.click(screen.getByRole('button', { name: 'Request' }));
    expect(sent(calls)).toEqual(['POST /api/main csrf-1']);
  });

  it('shows a server error and stays usable', async () => {
    stubFetch({ 'POST /api/main': () => errorResponse(500, 'Upstream down') });
    const { user } = renderWithProviders(<Control {...shape} item={action({ onRun: post('/api/main') })} />);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Request' });
    await user.click(button);
    expect((await screen.findByRole('alert')).textContent).toContain('Upstream down');
    expect(button.disabled).toBe(false);
  });

  it('needs two taps for a confirm action', async () => {
    const { calls } = stubFetch(SUB_ROUTES);
    const { user } = renderWithProviders(
      <Control
        {...shape}
        item={action({ label: 'Cancel', confirm: true, variant: 'danger', onRun: post('/api/main') })}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(sent(calls)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    expect(sent(calls)).toEqual(['POST /api/main csrf-1']);
  });

  it('runs each flattened sub action, confirming the destructive one', async () => {
    const { calls } = stubFetch(SUB_ROUTES);
    const { user } = renderWithProviders(
      <Control
        {...shape}
        item={action({
          menuItems: [
            { key: 'one', label: 'Plain sub', onSelect: post('/api/sub') },
            { key: 'two', label: 'Delete sub', confirm: true, onSelect: post('/api/main') },
          ],
        })}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Plain sub' }));
    expect(sent(calls)).toEqual(['POST /api/sub csrf-1']);
    await user.click(screen.getByRole('button', { name: 'Delete sub' }));
    expect(sent(calls)).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    expect(sent(calls)).toEqual(['POST /api/sub csrf-1', 'POST /api/main csrf-1']);
  });

  it('keeps a disabled action inert and explains why', async () => {
    const onRun = vi.fn();
    const { user } = renderWithProviders(
      <Control {...shape} item={action({ availability: { state: 'disabled', reason: 'Quota used up' }, onRun })} />,
    );
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Request' });
    await user.click(button);
    expect(button.disabled).toBe(true);
    expect(screen.getByText('Quota used up')).toBeTruthy();
    expect(onRun).not.toHaveBeenCalled();
  });

  it('runs onRun when a link action is clicked', async () => {
    const onRun = followBlocked();
    const { user } = renderWithProviders(
      <Control {...shape} item={action({ href: '/api/file', download: true, onRun })} />,
    );
    const link = screen.getByRole('link', { name: 'Request' });
    expect(link.getAttribute('href')).toBe('/api/file');
    await user.click(link);
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it('disables a link it cannot open', () => {
    renderWithProviders(<Control {...shape} item={action({ href: 'javascript:alert(1)' })} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Request' }).disabled).toBe(true);
    expect(screen.getByText('Link unavailable')).toBeTruthy();
  });
});

const QUOTAS: QuotaLookup = {
  groups: [],
  get: () => ({
    integration: 'seerr',
    kind: 'movie',
    label: 'Movies',
    bucket: { limit: 5, used: 4, remaining: 1, days: 7, restricted: false },
  }),
  refresh: async () => undefined,
};

function Split({ items }: { readonly items: readonly TitleActionItem[] }): JSX.Element {
  const toast = useToast();
  const ctx: Pick<TitleActionContext, 'toast'> = { toast };
  const rows = buildWindowToolRows(items, ctx);
  const model = rows.request ?? rows.consume;
  return model ? <SplitActionButton model={model} ctx={ctx} quotas={QUOTAS} /> : <span>nothing</span>;
}

describe('SplitActionButton', () => {
  it('runs the main key and a menu entry', async () => {
    const { calls } = stubFetch(SUB_ROUTES);
    const { user } = renderWithProviders(
      <Split
        items={[
          action({ onRun: post('/api/main'), quota: { integration: 'seerr', kind: 'movie' } }),
          action({ id: 'request-4k', label: 'Request in 4K', priority: 20, onRun: post('/api/sub') }),
        ]}
      />,
    );
    expect(screen.getByText('1/5 left')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Request' }));
    expect(sent(calls)).toEqual(['POST /api/main csrf-1']);
    await user.click(screen.getByRole('button', { name: 'More request options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Request in 4K' }));
    expect(sent(calls)).toEqual(['POST /api/main csrf-1', 'POST /api/sub csrf-1']);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens and closes the menu from a status-only main key', async () => {
    const onSelect = vi.fn();
    const { user } = renderWithProviders(
      <Split items={[action({ label: 'Requested', menuItems: [{ key: 'v', label: 'View', onSelect }] })]} />,
    );
    const main = screen.getByRole('button', { name: 'Requested' });
    await user.click(main);
    expect(screen.getByRole('menu')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    await user.click(main);
    await user.click(screen.getByRole('menuitem', { name: 'View' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('needs two taps on a confirm main key', async () => {
    const { calls } = stubFetch(SUB_ROUTES);
    const { user } = renderWithProviders(
      <Split
        items={[action({ id: 'cancel-request', label: 'Cancel', confirm: true, onRun: post('/api/main') })]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(sent(calls)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    expect(sent(calls)).toEqual(['POST /api/main csrf-1']);
  });

  it('keeps two taps for menu entries of a confirm action', async () => {
    const { calls } = stubFetch(SUB_ROUTES);
    const { user } = renderWithProviders(
      <Split
        items={[
          action({
            id: 'cancel-request',
            label: 'Cancel',
            confirm: true,
            onRun: post('/api/main'),
            menuItems: [{ key: 'all', label: 'Cancel all', onSelect: post('/api/sub') }],
          }),
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'More request options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Cancel all' }));
    expect(sent(calls)).toEqual([]);
    await user.click(screen.getByRole('menuitem', { name: 'Are you sure?' }));
    expect(sent(calls)).toEqual(['POST /api/sub csrf-1']);
  });

  it('keeps two taps when a confirm sub entry is promoted to the main key', async () => {
    const { calls } = stubFetch(SUB_ROUTES);
    const { user } = renderWithProviders(
      <Split
        items={[
          action({
            menuItems: [
              { key: 'a', label: 'Cancel HD', confirm: true, onSelect: post('/api/main') },
              { key: 'b', label: 'Cancel 4K', confirm: true, onSelect: post('/api/sub') },
            ],
          }),
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Cancel HD' }));
    expect(sent(calls)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    expect(sent(calls)).toEqual(['POST /api/main csrf-1']);
  });

  it('keeps two taps for the menu of a secondary confirm action', async () => {
    const { calls } = stubFetch(SUB_ROUTES);
    const { user } = renderWithProviders(
      <Split
        items={[
          action({ onRun: post('/api/main') }),
          action({
            id: 'cancel-request',
            label: 'Cancel',
            confirm: true,
            priority: 20,
            menuItems: [{ key: 'all', label: 'Cancel all', onSelect: post('/api/sub') }],
          }),
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'More request options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Cancel all' }));
    expect(sent(calls)).toEqual([]);
    await user.click(screen.getByRole('menuitem', { name: 'Are you sure?' }));
    expect(sent(calls)).toEqual(['POST /api/sub csrf-1']);
  });

  it('runs onRun from a link main key and disables an unsafe one', async () => {
    const onRun = followBlocked();
    const download = { id: 'download', label: 'Download', icon: Download, download: true } as const;
    const { user, rerender } = renderWithProviders(
      <Split items={[action({ ...download, href: '/api/file', onRun })]} />,
    );
    await user.click(screen.getByRole('link', { name: 'Download' }));
    expect(onRun).toHaveBeenCalledTimes(1);
    rerender(<Split items={[action({ ...download, href: '//evil' })]} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Download' }).disabled).toBe(true);
    expect(screen.getByText('Link unavailable')).toBeTruthy();
  });
});

describe('actionToMenuItem', () => {
  function Menu({ item }: { readonly item: TitleActionItem }): JSX.Element {
    const toast = useToast();
    return (
      <OverflowMenu label="More" allowSingleItemMenu items={[actionToMenuItem(item, { toast })]} />
    );
  }

  it('opens an external link in a new tab', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { user } = renderWithProviders(
      <Menu item={action({ href: 'https://example.invalid/t', external: true })} />,
    );
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: 'Request' }));
    expect(open).toHaveBeenCalledWith('https://example.invalid/t', '_blank', 'noopener,noreferrer');
  });

  it('assigns an internal link and reports a failing command', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    stubFetch({ 'POST /api/main': () => errorResponse(500, 'Nope') });
    const { user } = renderWithProviders(<Menu item={action({ href: '/api/file', onRun: post('/api/main') })} />);
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: 'Request' }));
    expect(assign).toHaveBeenCalledWith('/api/file');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Nope'));
  });
});
