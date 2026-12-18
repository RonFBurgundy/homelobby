import { useState } from 'react';
import { BookOpen, Newspaper, Settings2 } from 'lucide-react';
import {
  type AccountPanelRegistry,
  type AccountSectionRegistry,
  parsePanelData,
  type PanelSchema,
} from '../../account';
import { type DiscoverRegistry, type DiscoverRowProvider, defineLoad } from '../../discover';
import type { InboxAdapter, InboxRegistry, UnifiedInboxItem } from '../../notifications';
import type { PageRegistry } from '../../pages';
import type { RequestUiAdapter, RequestUiRegistry, RequestUiSource } from '../../requests';
import type { SearchGroup, SearchRegistry } from '../../search';
import type { SettingsSectionRegistry } from '../../settings';

/**
 * The whole frontend side of the invented Panelarr (comics) service, written against public
 * exports only. Everything it needs from the server goes through `PanelarrApi`, so a test can
 * count what it calls.
 */

export const PANELARR_FEATURE = 'comics';
const FEATURE = [PANELARR_FEATURE] as const;

export interface PanelarrApi {
  /** Called from inside a render hook, so a test can tell whether a hook ran at all. */
  onHook(name: 'discover' | 'requests'): void;
  /** Discover load step. */
  loadPullList(): Promise<readonly string[]>;
  search(query: string, signal: AbortSignal): Promise<readonly string[]>;
  fetchInbox(): Promise<UnifiedInboxItem[]>;
  fetchUnread(): Promise<number>;
  markRead(itemId: string): Promise<void>;
  markAllRead(): Promise<void>;
}

/** One entry per registry the host app builds. Pass the ones a test renders. */
export interface PanelarrRegistries {
  readonly pages: PageRegistry;
  readonly discover: DiscoverRegistry;
  readonly search: SearchRegistry;
  readonly requests: RequestUiRegistry;
  readonly inbox: InboxRegistry;
  readonly accountSections: AccountSectionRegistry;
  readonly accountPanels: AccountPanelRegistry;
  readonly settingsSections: SettingsSectionRegistry;
}

/** What the Account panel reads from `summary.integrations.panelarr`. */
const READING_SCHEMA: PanelSchema<{ unread: number }> = {
  safeParse(data) {
    if (typeof data === 'object' && data !== null && 'unread' in data && typeof data.unread === 'number') {
      return { success: true, data: { unread: data.unread } };
    }
    return { success: false, error: { issues: [{ path: ['unread'], code: 'invalid_type' }] } };
  },
};

function discoverProvider(api: PanelarrApi): DiscoverRowProvider {
  return {
    id: 'comics',
    order: 85,
    requiresAnyFeature: FEATURE,
    useProvider() {
      api.onHook('discover');
      const [titles, setTitles] = useState<readonly string[]>(['Pull list']);
      return {
        load: defineLoad({
          start: () => api.loadPullList(),
          apply: (result) => {
            if (result.status === 'fulfilled') setTitles(result.value);
          },
        }),
        configured: true,
        buildRows: () =>
          titles.map((title) => ({
            key: 'comics_pull_list',
            title,
            render: () => <section key="comics_pull_list">{`ROW:${title}`}</section>,
          })),
      };
    },
    filters: [
      {
        id: 'comics',
        label: 'Comics',
        order: 70,
        requiresAnyFeature: FEATURE,
        searchPlaceholder: 'Search comics...',
        render: () => <div>BODY:comics</div>,
      },
    ],
  };
}

function requestAdapter(api: PanelarrApi): RequestUiAdapter {
  return {
    id: 'comics',
    domain: 'comics',
    label: 'Comics',
    icon: Newspaper,
    order: 40,
    requiresAnyFeature: FEATURE,
    useItems(ctx): RequestUiSource {
      api.onHook('requests');
      return {
        items: [
          {
            key: 'comics-1',
            adapterId: 'comics',
            domain: 'comics',
            domainLabel: 'Comic',
            title: 'Saga',
            subtitle: 'Issue 12',
            coverUrl: null,
            status: 'pending',
            createdAt: '2026-03-02T00:00:00.000Z',
            sortTime: 1,
            canCancel: true,
            onCancel: () => ctx.runCancel('comics-1', async () => undefined),
            issueTarget: null,
            groupId: null,
            groupKind: null,
            groupLabel: null,
          },
        ],
        loading: false,
        loadingMore: false,
        error: null,
        loadMoreError: null,
        hasMore: false,
        configured: true,
        loadMore: async () => undefined,
        refresh: async () => undefined,
      };
    },
  };
}

function inboxAdapter(api: PanelarrApi): InboxAdapter {
  return {
    id: 'comics',
    label: 'Comics',
    requiresAnyFeature: FEATURE,
    fetchItems: () => api.fetchInbox(),
    fetchUnread: () => api.fetchUnread(),
    markRead: (itemId) => api.markRead(itemId),
    markAllRead: () => api.markAllRead(),
  };
}

/**
 * Adds every Panelarr part to the given registries. Returns one function that removes them all
 * again, so a test can register into the app-wide default registries and leave nothing behind.
 */
export function registerPanelarr(registries: PanelarrRegistries, api: PanelarrApi): () => void {
  const releases: Array<() => void> = [];

  releases.push(
    registries.pages.register({
      id: 'comics',
      label: 'Comics',
      description: 'Comic library',
      group: 'media',
      icon: Newspaper,
      order: 35,
      mobile: true,
      requiresAnyFeature: FEATURE,
      render: () => <section data-testid="comics-view">Comic shelf</section>,
    }),
  );

  releases.push(registries.discover.register(discoverProvider(api)));

  releases.push(registries.search.register({
    id: 'comics',
    label: 'Comics',
    domain: 'comics',
    order: 55,
    requiresAnyFeature: FEATURE,
    async search(query, signal): Promise<readonly SearchGroup[]> {
      const titles = await api.search(query, signal);
      return [
        {
          id: 'comics-results',
          title: 'Comics',
          providerId: 'comics',
          items: titles,
          render: () => <span>{`rendered-comics:${titles.join(',')}`}</span>,
        },
      ];
    },
  }));

  const adapter = requestAdapter(api);
  registries.requests.register(adapter);
  releases.push(() => registries.requests.unregister(adapter.id));
  releases.push(registries.inbox.register(inboxAdapter(api)));

  releases.push(registries.accountSections.register({
    id: 'comics',
    label: 'Comics',
    icon: BookOpen,
    order: 35,
    standalone: true,
    requiresAnyFeature: FEATURE,
    render: () => <p>Comics reading list</p>,
  }));

  releases.push(registries.accountPanels.register({
    id: 'panelarr.reading',
    integration: 'panelarr',
    placement: 'profile',
    order: 40,
    requiresAnyFeature: FEATURE,
    render: ({ data }) => {
      const parsed = parsePanelData('panelarr.reading', READING_SCHEMA, data);
      return parsed ? <p>{`Unread comics: ${parsed.unread}`}</p> : null;
    },
  }));

  releases.push(registries.settingsSections.register({
    id: 'comics',
    label: 'Comics',
    description: 'Comics library options.',
    icon: Settings2,
    order: 50,
    requiresAnyFeature: FEATURE,
    render: () => <p>Comics settings body</p>,
  }));

  return () => {
    for (const release of releases.splice(0).reverse()) release();
  };
}
