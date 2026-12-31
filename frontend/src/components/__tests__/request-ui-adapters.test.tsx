// @vitest-environment happy-dom
import { cleanup, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Clapperboard } from 'lucide-react';
import {
  ALL_FILTER,
  buildFilterChips,
  buildRequestCursors,
  createDefaultRequestUiRegistry,
  createRequestUiRegistry,
  domainPresentation,
  hasInFlightItems,
  mergeRequestItems,
  registerDomainPresentation,
  type RequestUiAdapter,
  type RequestUiContext,
  type RequestUiSource,
  type UnifiedRequestItem,
} from '../../requests';
import { buildBookReport } from '../views/issues/issuesRegistry';
import { seerrRequestIssueTarget } from '../../requests/adapters/seerr';
import { oldestSortTime, sourcesToAdvance } from '../views/requests/requestPaging';
import { MyRequestsView } from '../views/MyRequestsView';
import { ALL_FEATURES } from './all-features';
import { resolveReportIssueTarget } from '../../actions';
import { renderWithProviders, stubFetch } from '../../test/dom';
import { openViewOptions } from '../../test/viewOptions';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Mounts the view and returns the domain pills behind its eye. */
async function domainPills(node: JSX.Element): Promise<{ popover: HTMLElement; names: string[] }> {
  stubFetch({});
  const { user } = renderWithProviders(node);
  const popover = await openViewOptions(user);
  const group = within(popover).getByRole('group', { name: 'Filter requests by domain' });
  const names = within(group)
    .getAllByRole('button')
    .map((button) => button.textContent ?? '');
  return { popover, names };
}

function item(over: Partial<UnifiedRequestItem> & { key: string }): UnifiedRequestItem {
  return {
    adapterId: 'x',
    domain: 'media',
    domainLabel: 'Movie',
    title: over.key,
    subtitle: '',
    coverUrl: null,
    status: 'pending',
    createdAt: '2026-01-01T00:00:00Z',
    sortTime: 0,
    canCancel: false,
    onCancel: async () => undefined,
    issueTarget: null,
    groupId: null,
    groupKind: null,
    groupLabel: null,
    ...over,
  };
}

function source(items: readonly UnifiedRequestItem[], over: Partial<RequestUiSource> = {}): RequestUiSource {
  return {
    items,
    loading: false,
    loadingMore: false,
    error: null,
    loadMoreError: null,
    hasMore: false,
    configured: true,
    loadMore: async () => undefined,
    refresh: async () => undefined,
    ...over,
  };
}

function fakeAdapter(id: string, order: number, items: readonly UnifiedRequestItem[]): RequestUiAdapter {
  return {
    id,
    domain: id,
    label: `Label ${id}`,
    icon: Clapperboard,
    order,
    useItems: () => source(items),
  };
}

describe('RequestUiRegistry', () => {
  it('registers the default adapters in order', () => {
    expect(
      createDefaultRequestUiRegistry()
        .list()
        .map((a) => a.id),
    ).toEqual(['seerr', 'trackseerr', 'books']);
  });

  it('rejects bad slugs and duplicates', () => {
    const registry = createRequestUiRegistry();
    expect(() => registry.register(fakeAdapter('Bad Id', 1, []))).toThrow(/slug/);
    registry.register(fakeAdapter('ok', 1, []));
    expect(() => registry.register(fakeAdapter('ok', 2, []))).toThrow(/already registered/);
  });

  it('sorts by order and keeps registration order for ties', () => {
    const registry = createRequestUiRegistry()
      .register(fakeAdapter('b', 5, []))
      .register(fakeAdapter('a', 1, []))
      .register(fakeAdapter('c', 5, []));
    expect(registry.list().map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('merge helpers', () => {
  it('builds chips from adapters after All', () => {
    const chips = buildFilterChips(createDefaultRequestUiRegistry().list());
    expect(chips.map((c) => c.label)).toEqual(['All', 'Movies & TV', 'Music', 'Books & Audio']);
    expect(chips[0]?.id).toBe(ALL_FILTER);
  });

  it('merges newest first across adapters', () => {
    const merged = mergeRequestItems([
      [item({ key: 'a1', sortTime: 10 }), item({ key: 'a2', sortTime: 1 })],
      [item({ key: 'b1', sortTime: 5 })],
    ]);
    expect(merged.map((i) => i.key)).toEqual(['a1', 'b1', 'a2']);
  });

  it('detects in-flight items', () => {
    expect(hasInFlightItems([item({ key: 'a', status: 'available' })])).toBe(false);
    expect(hasInFlightItems([item({ key: 'a', status: 'pending' })])).toBe(true);
  });

  it('scopes cursors to the filter', () => {
    const states = [
      { id: 'a', hasMore: true, times: [9, 5] },
      { id: 'b', hasMore: false, times: [] },
    ];
    expect(Object.keys(buildRequestCursors(ALL_FILTER, states, oldestSortTime))).toEqual(['a', 'b']);
    const only = buildRequestCursors('b', states, oldestSortTime);
    expect(Object.keys(only)).toEqual(['b']);
    expect(sourcesToAdvance(buildRequestCursors('a', states, oldestSortTime))).toEqual(['a']);
  });
});

describe('domainPresentation', () => {
  it('knows built-in domains', () => {
    expect(domainPresentation('media', 'tv').label).toBe('TV');
    expect(domainPresentation('media', 'movie').label).toBe('Movie');
    expect(domainPresentation('books', 'audiobook').label).toBe('Audiobook');
    expect(domainPresentation('music').label).toBe('Music');
  });

  it('falls back for an unknown domain and honours registration', () => {
    const fallback = domainPresentation('mystery-box');
    expect(fallback.label).toBe('Mystery box');
    expect(typeof fallback.icon).not.toBe('undefined');
    registerDomainPresentation('mystery-box', () => ({ label: 'Mystery', icon: Clapperboard }));
    expect(domainPresentation('mystery-box').label).toBe('Mystery');
  });
});

describe('MyRequestsView with a fake adapter', () => {
  it('shows a registered fakeflix adapter with a chip, items and cancel, without core edits', async () => {
    let seenCtx: RequestUiContext | null = null;
    const fakeflix: RequestUiAdapter = {
      id: 'fakeflix',
      domain: 'fakeflix',
      label: 'Fakeflix',
      icon: Clapperboard,
      order: 5,
      useItems: (ctx) => {
        seenCtx = ctx;
        return source([
          item({
            key: 'fakeflix-1',
            adapterId: 'fakeflix',
            domain: 'fakeflix',
            domainLabel: 'Fakeflix Show',
            title: 'Fakeflix Original',
            canCancel: true,
            sortTime: 99,
            onCancel: () => ctx.runCancel('fakeflix-1', async () => undefined),
          }),
        ]);
      },
    };
    const registry = createDefaultRequestUiRegistry().register(fakeflix);
    const html = renderToStaticMarkup(
      <MyRequestsView
        active={false}
        csrfToken="t"
        userId={1}
        availableFeatures={ALL_FEATURES}
        registry={registry}
      />,
    );
    expect(html).toContain('Fakeflix Original');
    expect(html).toContain('Fakeflix Show');
    expect(html).toContain('Cancel');
    const { names } = await domainPills(
      <MyRequestsView
        active={false}
        csrfToken="t"
        userId={1}
        availableFeatures={ALL_FEATURES}
        registry={registry}
      />,
    );
    expect(names).toContain('Fakeflix');
    expect(seenCtx).not.toBeNull();
  });
});

describe('request adapters and feature requirements', () => {
  const ids = (available: Iterable<string>): string[] =>
    createDefaultRequestUiRegistry()
      .list(new Set(available))
      .map((adapter) => adapter.id);

  it('lists each built-in source only while its feature is available', () => {
    expect(ids([])).toEqual([]);
    expect(ids(['movies_tv'])).toEqual(['seerr']);
    expect(ids(['music'])).toEqual(['trackseerr']);
    expect(ids(['books'])).toEqual(['books']);
    expect(ids(['audiobooks'])).toEqual(['books']);
    expect(ids(['movies_tv', 'music', 'books'])).toEqual(['seerr', 'trackseerr', 'books']);
    expect(createDefaultRequestUiRegistry().list()).toHaveLength(3);
  });

  function comicsAdapter(useItems: RequestUiAdapter['useItems']): RequestUiAdapter {
    return {
      id: 'comics',
      domain: 'comics',
      label: 'Comics',
      icon: Clapperboard,
      order: 40,
      requiresAnyFeature: ['comics'],
      useItems,
    };
  }

  const view = (registry: ReturnType<typeof createRequestUiRegistry>, available: ReadonlySet<string>): string =>
    renderToStaticMarkup(
      <MyRequestsView
        active={false}
        csrfToken="t"
        userId={1}
        availableFeatures={available}
        registry={registry}
      />,
    );

  it('never runs the hook of an adapter whose feature is unavailable', () => {
    const useItems = vi.fn(() => source([item({ key: 'comics-1', adapterId: 'comics', title: 'Comic One' })]));
    const registry = createRequestUiRegistry().register(comicsAdapter(useItems));
    const off = view(registry, new Set<string>());
    expect(useItems).not.toHaveBeenCalled();
    expect(off).not.toContain('Comic One');
  });

  it('shows a fake second integration once its feature is available', async () => {
    const useItems = vi.fn(() => source([item({ key: 'comics-1', adapterId: 'comics', title: 'Comic One' })]));
    const registry = createRequestUiRegistry().register(comicsAdapter(useItems));
    const on = view(registry, new Set(['comics']));
    expect(useItems).toHaveBeenCalled();
    expect(on).toContain('Comic One');
    const { names } = await domainPills(
      <MyRequestsView
        active={false}
        csrfToken="t"
        userId={1}
        availableFeatures={new Set(['comics'])}
        registry={registry}
      />,
    );
    expect(names).toContain('Comics');
  });

  it('offers Report issue on a request only while the issues feature is available', () => {
    const reportable = fakeAdapter('reportable', 1, [
      item({ key: 'r-1', title: 'Reportable', issueTarget: buildBookReport('book', '1', 'Reportable') }),
    ]);
    const registry = createRequestUiRegistry().register(reportable);
    expect(view(registry, new Set(['issues']))).toContain('Report issue');
    expect(view(registry, new Set<string>())).not.toContain('Report issue');
  });

  it('seerrRequestIssueTarget builds descriptors for available, pending, and processing requests and supports Ombi', () => {
    const base = {
      id: 1,
      mediaType: 'tv' as const,
      mediaId: 42,
      title: 'Severance',
      posterUrl: null,
      releaseDate: '2022-02-18',
      status: 'approved' as const,
      is4k: false,
      seasons: [1, 2],
      requestedBy: 'alice',
      canCancel: false,
      cancelRemovesRecordOnly: false,
      createdAt: '2026-01-01T00:00:00Z',
    };
    expect(seerrRequestIssueTarget({ ...base, mediaStatus: 'available' })).toEqual({
      provider: 'seerr',
      target: { kind: 'tv', id: '42', title: 'Severance' },
      structure: { seasons: [{ number: 1 }, { number: 2 }] },
    });
    expect(seerrRequestIssueTarget({ ...base, mediaStatus: 'partially_available' })?.target.id).toBe('42');
    expect(seerrRequestIssueTarget({ ...base, status: 'pending', mediaStatus: 'pending' })).toEqual({
      provider: 'seerr',
      target: { kind: 'tv', id: '42', title: 'Severance' },
      structure: { seasons: [{ number: 1 }, { number: 2 }] },
    });
    expect(seerrRequestIssueTarget({ ...base, status: 'pending', mediaStatus: 'processing' })?.target.id).toBe('42');
    // Ombi omits season structure and targets provider 'ombi'
    expect(seerrRequestIssueTarget({ ...base, status: 'pending', mediaStatus: 'pending' }, 'ombi')).toEqual({
      provider: 'ombi',
      target: { kind: 'tv', id: '42', title: 'Severance' },
    });
    expect(seerrRequestIssueTarget({ ...base, mediaId: 0, mediaStatus: 'available' })).toBeNull();
    expect(
      resolveReportIssueTarget({
        integration: 'seerr',
        kind: 'movie',
        id: '550',
        title: 'Fight Club',
        payload: { id: 550, mediaDbId: 12, mediaType: 'movie', title: 'Fight Club' },
      }).descriptor?.target.id,
    ).toBe('550');
  });
});

describe('MyRequestsView admin Everyone/Mine scope and requester meta', () => {
  it('defaults admins to Everyone (scope=all), shows Everyone | Mine toggle, and renders requester meta', async () => {
    let seenScope: string | undefined;
    const fakeflix: RequestUiAdapter = {
      id: 'fakeflix',
      domain: 'fakeflix',
      label: 'Fakeflix',
      icon: Clapperboard,
      order: 5,
      useItems: (ctx) => {
        seenScope = ctx.scope;
        return source([
          item({
            key: 'fakeflix-1',
            adapterId: 'fakeflix',
            domain: 'fakeflix',
            domainLabel: 'Fakeflix Show',
            title: 'Someone Else Show',
            requestedBy: 'bob',
            requestedByViewer: false,
            sortTime: 99,
          }),
        ]);
      },
    };
    const registry = createDefaultRequestUiRegistry().register(fakeflix);
    const html = renderToStaticMarkup(
      <MyRequestsView
        active={false}
        csrfToken="t"
        userId={1}
        isAdmin
        availableFeatures={ALL_FEATURES}
        registry={registry}
      />,
    );
    expect(seenScope).toBe('all');
    expect(html).toContain('aria-label="Requests"');
    expect(html).toContain('Requested by bob ·');
    const { popover } = await domainPills(
      <MyRequestsView
        active={false}
        csrfToken="t"
        userId={1}
        isAdmin
        availableFeatures={ALL_FEATURES}
        registry={registry}
      />,
    );
    const owners = within(popover).getByRole('group', { name: 'Filter requests by owner' });
    expect(within(owners).getByRole('button', { name: 'Everyone' })).toBeTruthy();
    expect(within(owners).getByRole('button', { name: 'Mine' })).toBeTruthy();
  });

  it('hides scope toggle for non-admins, passes scope=mine, and omits requester meta', () => {
    let seenScope: string | undefined;
    const fakeflix: RequestUiAdapter = {
      id: 'fakeflix',
      domain: 'fakeflix',
      label: 'Fakeflix',
      icon: Clapperboard,
      order: 5,
      useItems: (ctx) => {
        seenScope = ctx.scope;
        return source([
          item({
            key: 'fakeflix-1',
            adapterId: 'fakeflix',
            domain: 'fakeflix',
            domainLabel: 'Fakeflix Show',
            title: 'My Show',
            requestedBy: 'alice',
            requestedByViewer: true,
            sortTime: 99,
          }),
        ]);
      },
    };
    const registry = createDefaultRequestUiRegistry().register(fakeflix);
    const html = renderToStaticMarkup(
      <MyRequestsView
        active={false}
        csrfToken="t"
        userId={1}
        isAdmin={false}
        availableFeatures={ALL_FEATURES}
        registry={registry}
      />,
    );
    expect(seenScope).toBe('mine');
    expect(html).toContain('aria-label="My requests"');
    expect(html).not.toContain('<span>Everyone</span>');
    expect(html).not.toContain('Requested by alice');
  });
});
