// @vitest-environment happy-dom
import { cleanup, within } from '@testing-library/react';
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
import { DiscoverWithTypeKeys } from '../test/discoverKeys';
import { MyRequestsView } from '../components/views/MyRequestsView';
import { SettingsView } from '../components/views/SettingsView';
import { Header, NavHub, type HeaderProps } from '../components/layout';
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
import { renderWithProviders, stubFetch } from '../test/dom';
import { openViewOptions } from '../test/viewOptions';

/**
 * Panelarr, an invented panelarr service, registers one module per side and shows up everywhere the
 * shell reads a registry. These are static renders: effects never run, so what an effect would
 * fetch is stood in for by calling the registry functions the shell calls (see the notes inline).
 */

const BUILTIN = new Set<string>(Object.values(FEATURE_IDS));
const WITH_PANELARR: ReadonlySet<string> = new Set([...BUILTIN, 'panelarr']);
const WITHOUT_PANELARR: ReadonlySet<string> = BUILTIN;

const NOOP = (): void => undefined;

function inboxItem(): UnifiedInboxItem {
  return {
    key: 'panelarr:7',
    adapterId: 'panelarr',
    itemId: '7',
    sourceLabel: 'Panelarr',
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
      fetchMusicLibraryAlbumsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
      fetchMusicLibraryArtistsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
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
  // Under happy-dom a relative URL would otherwise reach for a real server.
  stubFetch({});
  vi.spyOn(console, 'warn').mockImplementation(NOOP);
});

afterEach(() => {
  for (const release of live.splice(0)) release();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function pageContext(): PageContext {
  return {
    user: { id: 1, username: 'alice', role: 'user' },
    isAdmin: false,
    csrfToken: 'csrf',
    availableFeatures: WITH_PANELARR,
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

function header(items: ReadonlyArray<PageDef>, filters: HeaderProps['discoverFilters'] = []): string {
  return renderToStaticMarkup(
    <Header
      appName="Home Lobby"
      appLogoUrl={null}
      username="alice"
      role="user"
      navItems={items}
      discoverFilters={filters}
      activeDiscoverFilter={null}
      onDiscoverFilterChange={vi.fn()}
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
    <DiscoverWithTypeKeys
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

describe('with the panelarr feature available', () => {
  afterEach(cleanup);

  it('shows a page in Header, NavHub and the mobile bar and resolves #/panelarr', () => {
    const r = rig();
    const items = visibleNavItems(r.registries.pages.list(), WITH_PANELARR, discoverFeatureIds(r.registries.discover), 'user');
    expect(items.map((p) => p.id)).toContain('panelarr');
    // The desktop bar and the mobile bar each render one key.
    expect(header(items).split('aria-label="Panelarr"').length - 1).toBe(2);
    expect(hub(items)).toContain('>Panelarr</span>');
    expect(hub(items)).toContain('Comic library');

    expect(parseRoute('#/panelarr')).toEqual({ tab: 'panelarr', filter: 'all' });
    const html = renderToStaticMarkup(<>{r.registries.pages.get('panelarr')?.render(pageContext())}</>);
    expect(html).toContain('Panelarr shelf');
  });

  it('shows a Discover row and a filter chip, and the filter body and route', () => {
    const r = rig();
    const all = discoverHtml(r, WITH_PANELARR, 'all');
    expect(all).toContain('ROW:Pull list');
    expect(all).toContain('aria-label="Panelarr"');
    const available = filterDiscoverRegistry(r.registries.discover, WITH_PANELARR);
    expect(header([], available.filters())).toContain('aria-label="Panelarr"');
    expect(r.api.onHook).toHaveBeenCalledWith('discover');

    expect(discoverHtml(r, WITH_PANELARR, 'panelarr')).toContain('BODY:panelarr');
    expect(parseRoute('#/discover/panelarr')).toEqual({ tab: 'discover', filter: 'panelarr' });
    expect(r.registries.discover.getFilter('panelarr')?.searchPlaceholder).toBe('Search panelarr…');
  });

  it('finds panelarr in search, under their own domain chip', async () => {
    const r = rig();
    const outcome = await searchOutcome(r.registries.search, WITH_PANELARR);
    expect(r.api.search).toHaveBeenCalledTimes(1);
    expect(outcome.groups.map((g) => g.id)).toContain('panelarr-results');
    const chips = listSearchDomains(r.registries.search.list(WITH_PANELARR));
    expect(chips).toContainEqual({ id: 'panelarr', label: 'Panelarr' });

    const html = searchHtml(r.registries.search, WITH_PANELARR, outcome.groups, 'all');
    expect(html).toContain('rendered-panelarr:Saga,Saga Deluxe');
    expect(searchHtml(r.registries.search, WITH_PANELARR, outcome.groups, 'panelarr')).toContain('rendered-panelarr:Saga');
    expect(searchHtml(r.registries.search, WITH_PANELARR, outcome.groups, 'music')).not.toContain('rendered-panelarr');
  });

  it('lists its requests under My Requests with a chip and a cancel action', async () => {
    const r = rig();
    const html = requestsHtml(r, WITH_PANELARR);
    expect(html).toContain('Saga');
    expect(html).toContain('Cancel');
    expect(r.api.onHook).toHaveBeenCalledWith('requests');

    // The chip is a pill behind the eye.
    const { user } = renderWithProviders(
      <MyRequestsView
        active={false}
        csrfToken="t"
        userId={1}
        availableFeatures={WITH_PANELARR}
        registry={r.registries.requests}
      />,
    );
    const popover = await openViewOptions(user);
    expect(within(popover).getByRole('button', { name: 'Panelarr' })).toBeTruthy();
  });

  it('adds an inbox adapter the bell registry lists, fetches and merges', async () => {
    const r = rig();
    const items = await readBell(r, WITH_PANELARR);
    expect(r.api.fetchInbox).toHaveBeenCalledTimes(1);
    expect(r.api.fetchUnread).toHaveBeenCalledTimes(1);
    expect(items.map((i) => i.key)).toContain('panelarr:7');
    expect(filterInboxRegistry(r.registries.inbox, WITH_PANELARR).get('panelarr')?.label).toBe('Panelarr');
  });

  it('adds an Account section, an Account panel and a Settings section', () => {
    const r = rig();
    const account = renderToStaticMarkup(
      <AccountView
        active={false}
        csrfToken="t"
        userId={1}
        availableFeatures={WITH_PANELARR}
        initialSection="panelarr"
        sections={r.registries.accountSections}
        panels={r.registries.accountPanels}
      />,
    );
    expect(account).toContain('>Panelarr<');
    expect(account).toContain('Panelarr reading list');

    const panel = renderToStaticMarkup(
      <AccountPanels
        registry={r.registries.accountPanels}
        placement="profile"
        available={WITH_PANELARR}
        integrations={{ panelarr: { unread: 4 } }}
        csrfToken={null}
        userId={1}
        reload={NOOP}
        notify={NOOP}
        updateIntegrationData={NOOP}
      />,
    );
    expect(panel).toContain('Unread panelarr: 4');
    // The server sent nothing for this integration: no panel.
    expect(
      renderToStaticMarkup(
        <AccountPanels
          registry={r.registries.accountPanels}
          placement="profile"
          available={WITH_PANELARR}
          integrations={{}}
          csrfToken={null}
          userId={1}
          reload={NOOP}
          notify={NOOP}
          updateIntegrationData={NOOP}
        />,
      ),
    ).not.toContain('Unread panelarr');

    const settings = renderToStaticMarkup(
      <SettingsView
        csrfToken="t"
        userId={1}
        availableFeatures={WITH_PANELARR}
        initialSection="panelarr"
        sections={r.registries.settingsSections}
      />,
    );
    expect(settings).toContain('title="Panelarr library options."');
    expect(settings).toContain('Panelarr settings body');
  });
});

describe('without the panelarr feature', () => {
  it('shows none of it and calls none of its functions', async () => {
    const r = rig();

    const items = visibleNavItems(r.registries.pages.list(), WITHOUT_PANELARR, discoverFeatureIds(r.registries.discover), 'user');
    expect(items.map((p) => p.id)).not.toContain('panelarr');
    expect(header(items)).not.toContain('Panelarr');
    expect(hub(items)).not.toContain('Panelarr');

    expect(filterDiscoverRegistry(r.registries.discover, WITHOUT_PANELARR).providers().map((p) => p.id)).not.toContain('panelarr');
    const all = discoverHtml(r, WITHOUT_PANELARR, 'all');
    expect(all).not.toContain('ROW:Pull list');
    expect(all).not.toContain('>Panelarr<');
    // An unavailable filter falls back to the unified feed.
    expect(discoverHtml(r, WITHOUT_PANELARR, 'panelarr')).not.toContain('BODY:panelarr');

    const outcome = await searchOutcome(r.registries.search, WITHOUT_PANELARR);
    expect(outcome.groups.map((g) => g.id)).not.toContain('panelarr-results');
    expect(listSearchDomains(r.registries.search.list(WITHOUT_PANELARR)).map((c) => c.id)).not.toContain('panelarr');

    const requests = requestsHtml(r, WITHOUT_PANELARR);
    expect(requests).not.toContain('Saga');
    expect(requests).not.toContain('<span>Panelarr</span></button>');

    expect(await readBell(r, WITHOUT_PANELARR)).toEqual([]);

    expect(r.registries.accountSections.list(null, WITHOUT_PANELARR).map((s) => s.id)).not.toContain('panelarr');
    const settings = renderToStaticMarkup(
      <SettingsView csrfToken="t" userId={1} availableFeatures={WITHOUT_PANELARR} sections={r.registries.settingsSections} />,
    );
    expect(settings).not.toContain('Panelarr');
    const panel = renderToStaticMarkup(
      <AccountPanels
        registry={r.registries.accountPanels}
        placement="profile"
        available={WITHOUT_PANELARR}
        integrations={{ panelarr: { unread: 4 } }}
        csrfToken={null}
        userId={1}
        reload={NOOP}
        notify={NOOP}
        updateIntegrationData={NOOP}
      />,
    );
    expect(panel).not.toContain('Unread panelarr');

    for (const fn of Object.values(r.api)) expect(fn).not.toHaveBeenCalled();
  });

  it('redirects away from #/panelarr: the page is not visible', () => {
    const r = rig();
    const items = visibleNavItems(r.registries.pages.list(), WITHOUT_PANELARR, discoverFeatureIds(r.registries.discover), 'user');
    expect(items.some((p) => p.id === 'panelarr')).toBe(false);
    // The route still parses (the page is registered); the shell's isTabVisible check does the redirect.
    expect(parseRoute('#/panelarr').tab).toBe('panelarr');
  });
});

describe('unregistering', () => {
  it('removes the page and the Discover provider with their routes', () => {
    const r = rig();
    expect(parseRoute('#/panelarr').tab).toBe('panelarr');
    expect(parseRoute('#/discover/panelarr').filter).toBe('panelarr');
    r.cleanup();
    r.cleanup();
    expect(r.registries.pages.get('panelarr')).toBeUndefined();
    expect(r.registries.discover.providers().map((p) => p.id)).not.toContain('panelarr');
    expect(r.registries.discover.getFilter('panelarr')).toBeUndefined();
    expect(parseRoute('#/panelarr').tab).toBe('discover');
    expect(parseRoute('#/discover/panelarr').filter).toBe('all');
    const items = visibleNavItems(r.registries.pages.list(), WITH_PANELARR, discoverFeatureIds(r.registries.discover), 'user');
    expect(header(items)).not.toContain('Panelarr');
    expect(discoverHtml(r, WITH_PANELARR, 'all')).not.toContain('ROW:Pull list');
  });

  it('leaves nothing behind for the next test', () => {
    // The previous test's cleanup ran; a new rig registers the same ids without a duplicate error.
    const r = rig();
    expect(r.registries.pages.get('panelarr')?.id).toBe('panelarr');
    r.cleanup();
    // Every registry released its part, so registering again is not a duplicate.
    const again = registerPanelarr(r.registries, r.api);
    expect(r.registries.pages.get('panelarr')?.id).toBe('panelarr');
    again();
  });

  it('a registry built fresh has none of the parts', () => {
    expect(createDefaultPageRegistry().get('panelarr')).toBeUndefined();
    expect(createDefaultDiscoverRegistry().getFilter('panelarr')).toBeUndefined();
    expect(createDefaultSearchRegistry().list(WITH_PANELARR).map((p) => p.id)).not.toContain('panelarr');
    expect(createDefaultRequestUiRegistry().get('panelarr')).toBeUndefined();
    expect(createDefaultInboxRegistry(() => null).get('panelarr')).toBeUndefined();
    expect(createAccountPanelRegistry().list('profile', WITH_PANELARR)).toEqual([]);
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
      <MyRequestsView active={false} csrfToken="t" userId={1} availableFeatures={WITH_PANELARR} />,
    );
    expect(html).toContain('Saga');
    expect(r.api.onHook).toHaveBeenCalledWith('requests');
  });

  it('Account: AccountView renders sections and panels from the default registries', () => {
    sharedRig();
    const html = renderToStaticMarkup(
      <AccountView active={false} csrfToken="t" userId={1} availableFeatures={WITH_PANELARR} initialSection="panelarr" />,
    );
    expect(html).toContain('Panelarr reading list');
  });

  it('Settings: SettingsView renders sections from the default registry', () => {
    sharedRig();
    const html = renderToStaticMarkup(
      <SettingsView csrfToken="t" userId={1} availableFeatures={WITH_PANELARR} initialSection="panelarr" />,
    );
    expect(html).toContain('Panelarr settings body');
  });

  it('Account and Settings deep links resolve a new section', () => {
    const r = sharedRig();
    const pages = createDefaultPageRegistry();
    expect(accountPage.resolveSection?.('panelarr')).toBe('panelarr');
    expect(settingsPage.resolveSection?.('panelarr')).toBe('panelarr');
    expect(pages.get('account')).toBeDefined();
    r.cleanup();
    expect(accountPage.resolveSection?.('panelarr')).toBe('profile');
  });

  it('Search: the unified search registry is the default registry', async () => {
    const r = sharedRig();
    const outcome = await searchOutcome(getDefaultSearchRegistry(), WITH_PANELARR);
    expect(outcome.groups.map((g) => g.id)).toContain('panelarr-results');
    expect(r.api.search).toHaveBeenCalled();
  });

  it('Notification bell: the default inbox registry includes contributed adapters', () => {
    sharedRig();
    expect(createDefaultInboxRegistry(() => 'csrf').get('panelarr')).toBeDefined();
  });
});
