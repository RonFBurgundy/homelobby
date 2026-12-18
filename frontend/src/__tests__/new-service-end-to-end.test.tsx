import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS } from '@homelobby/shared';
import {
  createAccountPanelRegistry,
  createDefaultAccountPanels,
  createDefaultAccountSections,
  getDefaultAccountPanels,
  getDefaultAccountSections,
} from '../account';
import { AccountView } from '../components/views/AccountView';
import { AccountPanels } from '../components/views/account/AccountPanels';
import { DiscoverSearchResults } from '../components/views/DiscoverSearchResults';
import { DiscoverView } from '../components/views/DiscoverView';
import { MyRequestsView } from '../components/views/MyRequestsView';
import { SettingsView } from '../components/views/SettingsView';
import { Header, NavHub } from '../components/layout';
import {
  createDefaultDiscoverRegistry,
  discoverFeatureIds,
  filterDiscoverRegistry,
} from '../discover';
import { parseRoute } from '../navigation';
import {
  createDefaultInboxRegistry,
  createInboxRegistry,
  filterInboxRegistry,
  getContributedInboxRegistry,
  mergeInbox,
  type UnifiedInboxItem,
} from '../notifications';
import {
  createDefaultPageRegistry,
  visibleNavItems,
  type PageContext,
  type PageDef,
} from '../pages';
import { createDefaultRequestUiRegistry, getDefaultRequestUiRegistry } from '../requests';
import {
  countGroupItems,
  createDefaultSearchRegistry,
  executeSearch,
  getDefaultSearchRegistry,
  listSearchDomains,
  type SearchRegistry,
} from '../search';
import { createDefaultSettingsSections, getDefaultSettingsSections } from '../settings';
import { accountPage } from '../pages/builtin/account';
import { settingsPage } from '../pages/builtin/settings';
import { registerPanelarr, type PanelarrApi, type PanelarrRegistries } from './fixtures/panelarr';

/**
 * Panelarr, an invented comics service, registers one module per side and shows up everywhere the
 * shell reads a registry. These are static renders: effects never run, so what an effect would
 * fetch is stood in for by calling the registry functions the shell calls (see the notes inline).
 */

const BUILTIN = new Set<string>(Object.values(FEATURE_IDS));
const WITH_COMICS: ReadonlySet<string> = new Set([...BUILTIN, 'comics']);
const WITHOUT_COMICS: ReadonlySet<string> = BUILTIN;

const NOOP = (): void => undefined;

function inboxItem(): UnifiedInboxItem {
  return {
    key: 'comics:7',
    adapterId: 'comics',
    itemId: '7',
    sourceLabel: 'Comics',
    title: 'Saga #13 is out',
    body: 'New issue',
    link: null,
    createdAt: '2026-03-04T00:00:00.000Z',
    read: false,
  };
}

interface Rig {
  readonly registries: PanelarrRegistries;
  readonly api: { [K in keyof PanelarrApi]: ReturnType<typeof vi.fn<PanelarrApi[K]>> };
  readonly cleanup: () => void;
}

const live: Array<() => void> = [];

/** Fresh registries with the built-ins, Panelarr registered on top, nothing shared between tests. */
function rig(): Rig {
  const api: Rig['api'] = {
    onHook: vi.fn<PanelarrApi['onHook']>(),
    loadPullList: vi.fn<PanelarrApi['loadPullList']>(async () => ['Pull list']),
    search: vi.fn<PanelarrApi['search']>(async () => ['Saga', 'Saga Deluxe']),
    fetchInbox: vi.fn<PanelarrApi['fetchInbox']>(async () => [inboxItem()]),
    fetchUnread: vi.fn<PanelarrApi['fetchUnread']>(async () => 2),
    markRead: vi.fn<PanelarrApi['markRead']>(async () => undefined),
    markAllRead: vi.fn<PanelarrApi['markAllRead']>(async () => undefined),
  };
  const registries: PanelarrRegistries = {
    pages: createDefaultPageRegistry(),
    discover: createDefaultDiscoverRegistry(),
    search: createDefaultSearchRegistry({
      fetchMediaDiscoverFn: vi.fn().mockResolvedValue({ configured: false }),
      searchMusicUnifiedFn: vi.fn().mockResolvedValue({ configured: false }),
      fetchBooksFn: vi.fn().mockResolvedValue({ configured: false }),
      fetchAudiobooksFn: vi.fn().mockResolvedValue({ configured: false }),
      searchRequestableBooksFn: vi.fn().mockResolvedValue({ results: [] }),
    }),
    requests: createDefaultRequestUiRegistry(),
    // Not the default registry: its built-in adapters would call the real fetch.
    inbox: createInboxRegistry(),
    accountSections: createDefaultAccountSections(),
    accountPanels: createDefaultAccountPanels(),
    settingsSections: createDefaultSettingsSections(),
  };
  const cleanup = registerPanelarr(registries, api);
  live.push(cleanup);
  return { registries, api, cleanup };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(NOOP);
});

afterEach(() => {
  for (const release of live.splice(0)) release();
  vi.restoreAllMocks();
});

function pageContext(): PageContext {
  return {
    user: { id: 1, username: 'alice', role: 'user' },
    isAdmin: false,
    csrfToken: 'csrf',
    availableFeatures: WITH_COMICS,
    featureKey: '',
    navigate: vi.fn(),
    refreshFeatures: vi.fn(),
    refreshAppInfo: vi.fn(),
    filter: 'all',
    status: {
      available: false,
      state: {
        overview: null,
        statusByServiceId: new Map(),
        loading: false,
        refreshing: false,
        error: null,
        refreshNow: () => Promise.resolve(),
      },
    },
    initialSearch: '',
    pageState: { get: () => undefined, set: () => undefined },
  };
}

function header(items: ReadonlyArray<PageDef>): string {
  return renderToStaticMarkup(
    <Header
      appName="Home Lobby"
      appLogoUrl={null}
      username="alice"
      role="user"
      navItems={items}
      activeTab="services"
      onTabChange={vi.fn()}
      isMenuOpen={false}
      onToggleMenu={vi.fn()}
      onSignOut={vi.fn()}
      health={null}
      healthError={null}
      csrfToken="csrf"
      userId={1}
      availableFeatures={new Set<string>()}
      onOpenAccountSection={vi.fn()}
      homeTab="services"
    />,
  );
}

function hub(items: ReadonlyArray<PageDef>): string {
  return renderToStaticMarkup(
    <NavHub
      isOpen
      navItems={items}
      onClose={vi.fn()}
      activeTab="services"
      onTabChange={vi.fn()}
      appName="Home Lobby"
      username="alice"
      role="user"
      health={null}
      healthError={null}
      onSignOut={vi.fn()}
    />,
  );
}

function discoverHtml(r: Rig, available: ReadonlySet<string>, initialFilter: string): string {
  return renderToStaticMarkup(
    <DiscoverView
      availableFeatures={available}
      active={false}
      isAdmin={false}
      csrfToken={null}
      userId={1}
      initialFilter={initialFilter}
      onNavigate={NOOP}
      registry={r.registries.discover}
    />,
  );
}

function requestsHtml(r: Rig, available: ReadonlySet<string>): string {
  return renderToStaticMarkup(
    <MyRequestsView
      active={false}
      csrfToken="t"
      userId={1}
      availableFeatures={available}
      registry={r.registries.requests}
    />,
  );
}

async function searchOutcome(registry: SearchRegistry, available: ReadonlySet<string>): ReturnType<typeof executeSearch> {
  return executeSearch('saga', new AbortController().signal, registry, available);
}

function searchHtml(registry: SearchRegistry, available: ReadonlySet<string>, groups: Awaited<ReturnType<typeof searchOutcome>>['groups'], domainFilter: string): string {
  const providers = registry.list(available);
  return renderToStaticMarkup(
    <DiscoverSearchResults
      query="saga"
      search={{
        active: true,
        loading: false,
        groups,
        providers,
        totalCount: countGroupItems(groups),
        error: null,
        submitNow: vi.fn(),
      }}
      domainFilter={domainFilter}
      onChangeDomainFilter={vi.fn()}
      onClearSearch={vi.fn()}
      scrollContainerRef={createRef<HTMLDivElement>()}
      onOpenSeerrDetail={vi.fn()}
      onOpenMusicDetail={vi.fn()}
      onRequestMusicItem={vi.fn().mockResolvedValue(undefined)}
      musicRequestingId={null}
      onOpenLibraryBook={vi.fn()}
      onOpenAudiobook={vi.fn()}
      onRequestBook={vi.fn().mockResolvedValue(undefined)}
      requestingBookId={null}
      requestedBookIds={new Set<string>()}
      bookRequestError={null}
      canRequest
    />,
  );
}

/** Stands in for the bell's effect: every adapter the filtered registry lists is fetched and merged. */
async function readBell(r: Rig, available: ReadonlySet<string>): Promise<UnifiedInboxItem[]> {
  const adapters = filterInboxRegistry(r.registries.inbox, available).list();
  const lists = await Promise.all(adapters.map((adapter) => adapter.fetchItems()));
  await Promise.all(adapters.map((adapter) => adapter.fetchUnread()));
  return mergeInbox(lists);
}

describe('with the comics feature available', () => {
  it('shows a page in Header, NavHub and the mobile bar and resolves #/comics', () => {
    const r = rig();
    const items = visibleNavItems(r.registries.pages.list(), WITH_COMICS, discoverFeatureIds(r.registries.discover), 'user');
    expect(items.map((p) => p.id)).toContain('comics');
    // The desktop bar and the mobile bar each render one key.
    expect(header(items).split('aria-label="Comics"').length - 1).toBe(2);
    expect(hub(items)).toContain('>Comics</span>');
    expect(hub(items)).toContain('Comic library');

    expect(parseRoute('#/comics')).toEqual({ tab: 'comics', filter: 'all' });
    const html = renderToStaticMarkup(<>{r.registries.pages.get('comics')?.render(pageContext())}</>);
    expect(html).toContain('Comic shelf');
  });

  it('shows a Discover row and a filter chip, and the filter body and route', () => {
    const r = rig();
    const all = discoverHtml(r, WITH_COMICS, 'all');
    expect(all).toContain('ROW:Pull list');
    expect(all).toContain('>Comics<');
    expect(r.api.onHook).toHaveBeenCalledWith('discover');

    expect(discoverHtml(r, WITH_COMICS, 'comics')).toContain('BODY:comics');
    expect(parseRoute('#/discover/comics')).toEqual({ tab: 'discover', filter: 'comics' });
    expect(r.registries.discover.getFilter('comics')?.searchPlaceholder).toBe('Search comics...');
  });

  it('finds comics in search, under their own domain chip', async () => {
    const r = rig();
    const outcome = await searchOutcome(r.registries.search, WITH_COMICS);
    expect(r.api.search).toHaveBeenCalledTimes(1);
    expect(outcome.groups.map((g) => g.id)).toContain('comics-results');
    const chips = listSearchDomains(r.registries.search.list(WITH_COMICS));
    expect(chips).toContainEqual({ id: 'comics', label: 'Comics' });

    const html = searchHtml(r.registries.search, WITH_COMICS, outcome.groups, 'all');
    expect(html).toContain('rendered-comics:Saga,Saga Deluxe');
    expect(searchHtml(r.registries.search, WITH_COMICS, outcome.groups, 'comics')).toContain('rendered-comics:Saga');
    expect(searchHtml(r.registries.search, WITH_COMICS, outcome.groups, 'music')).not.toContain('rendered-comics');
  });

  it('lists its requests under My Requests with a chip and a cancel action', () => {
    const r = rig();
    const html = requestsHtml(r, WITH_COMICS);
    expect(html).toContain('Comics</button>');
    expect(html).toContain('Saga');
    expect(html).toContain('Cancel');
    expect(r.api.onHook).toHaveBeenCalledWith('requests');
  });

  it('adds an inbox adapter the bell registry lists, fetches and merges', async () => {
    const r = rig();
    const items = await readBell(r, WITH_COMICS);
    expect(r.api.fetchInbox).toHaveBeenCalledTimes(1);
    expect(r.api.fetchUnread).toHaveBeenCalledTimes(1);
    expect(items.map((i) => i.key)).toContain('comics:7');
    expect(filterInboxRegistry(r.registries.inbox, WITH_COMICS).get('comics')?.label).toBe('Comics');
  });

  it('adds an Account section, an Account panel and a Settings section', () => {
    const r = rig();
    const account = renderToStaticMarkup(
      <AccountView
        active={false}
        csrfToken="t"
        userId={1}
        availableFeatures={WITH_COMICS}
        initialSection="comics"
        sections={r.registries.accountSections}
        panels={r.registries.accountPanels}
      />,
    );
    expect(account).toContain('>Comics<');
    expect(account).toContain('Comics reading list');

    const panel = renderToStaticMarkup(
      <AccountPanels
        registry={r.registries.accountPanels}
        placement="profile"
        available={WITH_COMICS}
        integrations={{ panelarr: { unread: 4 } }}
        csrfToken={null}
        userId={1}
        reload={NOOP}
        notify={NOOP}
        updateIntegrationData={NOOP}
      />,
    );
    expect(panel).toContain('Unread comics: 4');
    // The server sent nothing for this integration: no panel.
    expect(
      renderToStaticMarkup(
        <AccountPanels
          registry={r.registries.accountPanels}
          placement="profile"
          available={WITH_COMICS}
          integrations={{}}
          csrfToken={null}
          userId={1}
          reload={NOOP}
          notify={NOOP}
          updateIntegrationData={NOOP}
        />,
      ),
    ).not.toContain('Unread comics');

    const settings = renderToStaticMarkup(
      <SettingsView
        csrfToken="t"
        userId={1}
        availableFeatures={WITH_COMICS}
        initialSection="comics"
        sections={r.registries.settingsSections}
      />,
    );
    expect(settings).toContain('title="Comics library options."');
    expect(settings).toContain('Comics settings body');
  });
});

describe('without the comics feature', () => {
  it('shows none of it and calls none of its functions', async () => {
    const r = rig();

    const items = visibleNavItems(r.registries.pages.list(), WITHOUT_COMICS, discoverFeatureIds(r.registries.discover), 'user');
    expect(items.map((p) => p.id)).not.toContain('comics');
    expect(header(items)).not.toContain('Comics');
    expect(hub(items)).not.toContain('Comics');

    expect(filterDiscoverRegistry(r.registries.discover, WITHOUT_COMICS).providers().map((p) => p.id)).not.toContain('comics');
    const all = discoverHtml(r, WITHOUT_COMICS, 'all');
    expect(all).not.toContain('ROW:Pull list');
    expect(all).not.toContain('>Comics<');
    // An unavailable filter falls back to the unified feed.
    expect(discoverHtml(r, WITHOUT_COMICS, 'comics')).not.toContain('BODY:comics');

    const outcome = await searchOutcome(r.registries.search, WITHOUT_COMICS);
    expect(outcome.groups.map((g) => g.id)).not.toContain('comics-results');
    expect(listSearchDomains(r.registries.search.list(WITHOUT_COMICS)).map((c) => c.id)).not.toContain('comics');

    const requests = requestsHtml(r, WITHOUT_COMICS);
    expect(requests).not.toContain('Saga');
    expect(requests).not.toContain('Comics</button>');

    expect(await readBell(r, WITHOUT_COMICS)).toEqual([]);

    expect(r.registries.accountSections.list(null, WITHOUT_COMICS).map((s) => s.id)).not.toContain('comics');
    const settings = renderToStaticMarkup(
      <SettingsView csrfToken="t" userId={1} availableFeatures={WITHOUT_COMICS} sections={r.registries.settingsSections} />,
    );
    expect(settings).not.toContain('Comics');
    const panel = renderToStaticMarkup(
      <AccountPanels
        registry={r.registries.accountPanels}
        placement="profile"
        available={WITHOUT_COMICS}
        integrations={{ panelarr: { unread: 4 } }}
        csrfToken={null}
        userId={1}
        reload={NOOP}
        notify={NOOP}
        updateIntegrationData={NOOP}
      />,
    );
    expect(panel).not.toContain('Unread comics');

    for (const fn of Object.values(r.api)) expect(fn).not.toHaveBeenCalled();
  });

  it('redirects away from #/comics: the page is not visible', () => {
    const r = rig();
    const items = visibleNavItems(r.registries.pages.list(), WITHOUT_COMICS, discoverFeatureIds(r.registries.discover), 'user');
    expect(items.some((p) => p.id === 'comics')).toBe(false);
    // The route still parses (the page is registered); the shell's isTabVisible check does the redirect.
    expect(parseRoute('#/comics').tab).toBe('comics');
  });
});

describe('unregistering', () => {
  it('removes the page and the Discover provider with their routes', () => {
    const r = rig();
    expect(parseRoute('#/comics').tab).toBe('comics');
    expect(parseRoute('#/discover/comics').filter).toBe('comics');
    r.cleanup();
    r.cleanup();
    expect(r.registries.pages.get('comics')).toBeUndefined();
    expect(r.registries.discover.providers().map((p) => p.id)).not.toContain('comics');
    expect(r.registries.discover.getFilter('comics')).toBeUndefined();
    expect(parseRoute('#/comics').tab).toBe('discover');
    expect(parseRoute('#/discover/comics').filter).toBe('all');
    const items = visibleNavItems(r.registries.pages.list(), WITH_COMICS, discoverFeatureIds(r.registries.discover), 'user');
    expect(header(items)).not.toContain('Comics');
    expect(discoverHtml(r, WITH_COMICS, 'all')).not.toContain('ROW:Pull list');
  });

  it('leaves nothing behind for the next test', () => {
    // The previous test's cleanup ran; a new rig registers the same ids without a duplicate error.
    const r = rig();
    expect(r.registries.pages.get('comics')?.id).toBe('comics');
    r.cleanup();
    // Every registry released its part, so registering again is not a duplicate.
    const again = registerPanelarr(r.registries, r.api);
    expect(r.registries.pages.get('comics')?.id).toBe('comics');
    again();
  });

  it('a registry built fresh has none of the parts', () => {
    expect(createDefaultPageRegistry().get('comics')).toBeUndefined();
    expect(createDefaultDiscoverRegistry().getFilter('comics')).toBeUndefined();
    expect(createDefaultSearchRegistry().list(WITH_COMICS).map((p) => p.id)).not.toContain('comics');
    expect(createDefaultRequestUiRegistry().get('comics')).toBeUndefined();
    expect(createDefaultInboxRegistry(() => null).get('comics')).toBeUndefined();
    expect(createAccountPanelRegistry().list('profile', WITH_COMICS)).toEqual([]);
  });
});

/*
 * The shell's own views read the app-wide default registries, so a service registers into those
 * (getDefault*Registry, getContributedInboxRegistry) without editing a core file. Each part is
 * released again so one test does not see the previous one's service.
 */
function sharedRig(): Rig {
  const base = rig();
  const api = base.api;
  const registries: PanelarrRegistries = {
    pages: createDefaultPageRegistry(),
    discover: createDefaultDiscoverRegistry(),
    search: getDefaultSearchRegistry(),
    requests: getDefaultRequestUiRegistry(),
    inbox: getContributedInboxRegistry(),
    accountSections: getDefaultAccountSections(),
    accountPanels: getDefaultAccountPanels(),
    settingsSections: getDefaultSettingsSections(),
  };
  const cleanup = registerPanelarr(registries, api);
  live.push(cleanup);
  return { registries, api, cleanup };
}

describe('the shell registries a new service reaches without a core edit', () => {
  it('My Requests: MyRequestsView lists adapters from the default registry', () => {
    const r = sharedRig();
    const html = renderToStaticMarkup(
      <MyRequestsView active={false} csrfToken="t" userId={1} availableFeatures={WITH_COMICS} />,
    );
    expect(html).toContain('Saga');
    expect(r.api.onHook).toHaveBeenCalledWith('requests');
  });

  it('Account: AccountView renders sections and panels from the default registries', () => {
    sharedRig();
    const html = renderToStaticMarkup(
      <AccountView active={false} csrfToken="t" userId={1} availableFeatures={WITH_COMICS} initialSection="comics" />,
    );
    expect(html).toContain('Comics reading list');
  });

  it('Settings: SettingsView renders sections from the default registry', () => {
    sharedRig();
    const html = renderToStaticMarkup(
      <SettingsView csrfToken="t" userId={1} availableFeatures={WITH_COMICS} initialSection="comics" />,
    );
    expect(html).toContain('Comics settings body');
  });

  it('Account and Settings deep links resolve a new section', () => {
    const r = sharedRig();
    const pages = createDefaultPageRegistry();
    expect(accountPage.resolveSection?.('comics')).toBe('comics');
    expect(settingsPage.resolveSection?.('comics')).toBe('comics');
    expect(pages.get('account')).toBeDefined();
    r.cleanup();
    expect(accountPage.resolveSection?.('comics')).toBe('profile');
  });

  it('Search: the unified search registry is the default registry', async () => {
    const r = sharedRig();
    const outcome = await searchOutcome(getDefaultSearchRegistry(), WITH_COMICS);
    expect(outcome.groups.map((g) => g.id)).toContain('comics-results');
    expect(r.api.search).toHaveBeenCalled();
  });

  it('Notification bell: the default inbox registry includes contributed adapters', () => {
    sharedRig();
    expect(createDefaultInboxRegistry(() => 'csrf').get('comics')).toBeDefined();
  });
});
