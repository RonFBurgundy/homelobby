import { describe, expect, it } from 'vitest';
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
import { oldestSortTime, sourcesToAdvance } from '../views/requests/requestPaging';
import { MyRequestsView } from '../views/MyRequestsView';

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
  it('shows a registered fakeflix adapter with a chip, items and cancel, without core edits', () => {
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
      <MyRequestsView active={false} csrfToken="t" userId={1} registry={registry} />,
    );
    expect(html).toContain('Fakeflix</button>');
    expect(html).toContain('Fakeflix Original');
    expect(html).toContain('Fakeflix Show');
    expect(html).toContain('Cancel');
    expect(seenCtx).not.toBeNull();
  });
});
