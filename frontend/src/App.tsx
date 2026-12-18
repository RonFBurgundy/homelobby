import { useEffect, useMemo, useRef, useState } from 'react';
import { Radio } from 'lucide-react';
import type { HealthResponse } from '@homelobby/shared';
import { Header, NavHub, PageFrame } from './components/layout';
import {
  discoverFeatureIds,
  filterDiscoverRegistry,
  getDefaultDiscoverRegistry,
  unavailableFilterRedirect,
} from './discover';
import { FEATURE_IDS } from '@homelobby/shared';
import { FeaturesProvider, useFeatures } from './features';
import { LoginView, type DiscoverFilter } from './components/views';
import {
  PreferencesProvider,
  useAuth,
  useHistoryLayer,
  usePreferences,
  useStatus,
} from './hooks';
import { DensityProvider } from './components/ui';
import { fetchHealth } from './services';
import {
  HOME_ROUTE,
  formatRoute,
  initHistory,
  navigate,
  parseRoute,
  setHomeRoute,
  type BrowseRef,
  subscribe,
} from './navigation';
import { getDefaultPageRegistry, isTabVisible, landingTab, visibleNavItems } from './pages';
import type { PageContext, PageStateStore } from './pages';
import { parseGuideFromSearch } from './pages/builtin';

export { parseGuideFromSearch };

/** Hash wins when present; otherwise a `?guide=` deep link opens the Guides tab. */
export function resolveInitialTab(hash: string, search: string): string {
  if (!hash && parseGuideFromSearch(search) !== null) {
    return 'guides';
  }
  return parseTabFromHash(hash);
}

export function parseTabFromHash(hash: string): string {
  return parseRoute(hash).tab;
}

export function App(): JSX.Element {
  const auth = useAuth();
  const userId = auth.user?.id ?? null;
  const preferencesState = usePreferences(auth.csrfToken, userId);
  const featuresState = useFeatures(auth.status === 'authenticated', userId);
  const statusAvailable =
    featuresState.status === 'ready' && featuresState.available.has(FEATURE_IDS.status);
  const statusState = useStatus(
    auth.status === 'authenticated' && statusAvailable,
    auth.user?.role === 'admin',
    auth.csrfToken,
    userId,
  );
  const featuresLoading = auth.status === 'authenticated' && featuresState.status === 'loading';
  const pageRegistry = getDefaultPageRegistry();
  const pages = pageRegistry.list();
  const navItems = useMemo(
    () =>
      visibleNavItems(
        pages,
        featuresState.available,
        discoverFeatureIds(getDefaultDiscoverRegistry()),
        auth.user?.role ?? 'user',
      ),
    [pages, featuresState.available, auth.user?.role],
  );
  const homeTab = landingTab(navItems);
  const discoverRegistry = useMemo(
    () => filterDiscoverRegistry(getDefaultDiscoverRegistry(), featuresState.available),
    [featuresState.available],
  );
  // The view's provider list must not change while mounted, so a new feature set remounts it.
  const discoverKey = useMemo(
    () => [...featuresState.available].sort().join(','),
    [featuresState.available],
  );
  const [activeTab, setActiveTab] = useState<string>(() =>
    resolveInitialTab(window.location.hash, window.location.search),
  );
  const tabAllowed = isTabVisible(activeTab, navItems, pageRegistry);
  const [discoverFilter, setDiscoverFilter] = useState<DiscoverFilter>(() =>
    parseRoute(window.location.hash).filter,
  );
  const [browseRef, setBrowseRef] = useState<BrowseRef | undefined>(
    () => parseRoute(window.location.hash).browse,
  );
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  // The section each page was last sent to (`account:music`); a page keeps it across tab switches.
  const [pageSections, setPageSections] = useState<Readonly<Record<string, string | undefined>>>({});
  const [initialSearch] = useState<string>(() => window.location.search);
  // Per-user, outlives a page's mount: what a page wants back when the user returns to it.
  const pageStateRef = useRef<{ userId: number | null; values: Map<string, unknown> }>({
    userId,
    values: new Map(),
  });
  if (pageStateRef.current.userId !== userId) {
    pageStateRef.current = { userId, values: new Map() };
  }
  const pageState = useMemo<PageStateStore>(
    () => ({
      get: (key) => pageStateRef.current.values.get(key),
      set: (key, value) => {
        pageStateRef.current.values.set(key, value);
      },
    }),
    [],
  );
  const appName = health?.appName ?? 'Home Lobby';
  const appLogoUrl = health?.appLogoUrl ?? null;

  useEffect(() => {
    document.title = appName;
  }, [appName]);

  const lastHashRef = useRef<string>(window.location.hash);
  useHistoryLayer(menuOpen, () => setMenuOpen(false));

  useEffect(() => {
    const syncFromLocation = (): void => {
      const route = parseRoute(window.location.hash);
      setActiveTab(route.tab);
      setDiscoverFilter(route.filter);
      setBrowseRef((prev) =>
        prev?.sourceId === route.browse?.sourceId && prev?.entityId === route.browse?.entityId
          ? prev
          : route.browse,
      );
      const hash = formatRoute(route);
      if (hash !== lastHashRef.current) {
        lastHashRef.current = hash;
        setMenuOpen(false);
      }
    };

    initHistory(
      window.location.hash ||
        `#/${resolveInitialTab(window.location.hash, window.location.search)}`,
    );
    syncFromLocation();

    const unsubscribe = subscribe(syncFromLocation);
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);
    return () => {
      unsubscribe();
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('hashchange', syncFromLocation);
    };
  }, []);

  useEffect(() => {
    // A hidden tab (deep link, old bookmark) is replaced by the landing tab once features are known.
    if (auth.status !== 'authenticated' || featuresState.status === 'loading') {
      setHomeRoute(HOME_ROUTE);
      return;
    }
    // History must treat the landing tab as home, or Back returns to a hidden Discover.
    setHomeRoute({ tab: homeTab, filter: 'all' });
    if (!isTabVisible(activeTab, navItems, pageRegistry)) {
      navigate({ tab: homeTab, filter: 'all' });
      return;
    }
    // A Discover filter the server has no service for ends on plain Discover, without a new entry.
    const redirect = unavailableFilterRedirect(
      { tab: activeTab, filter: discoverFilter, browse: browseRef },
      discoverRegistry,
    );
    if (redirect) {
      navigate(redirect);
    }
  }, [
    auth.status,
    featuresState.status,
    activeTab,
    navItems,
    homeTab,
    discoverFilter,
    browseRef,
    discoverRegistry,
    pageRegistry,
  ]);

  const selectTab = (tab: string): void => {
    navigate({ tab: isTabVisible(tab, navItems, pageRegistry) ? tab : homeTab, filter: 'all' });
    setMenuOpen(false);
  };

  const setPageSection = (id: string, section: string | undefined): void => {
    setPageSections((prev) => ({ ...prev, [id]: section }));
  };

  const openAccountSection = (section: string): void => {
    navigateFromView(`account:${section}`);
  };

  const navigateFromView = (target: string): void => {
    const normalized = target.trim().toLowerCase();
    if (normalized === 'movies') {
      navigate(
        homeTab === 'discover' ? { tab: 'discover', filter: 'movies' } : { tab: homeTab, filter: 'all' },
      );
      setMenuOpen(false);
      return;
    }
    const separator = normalized.indexOf(':');
    if (separator >= 0) {
      const id = normalized.slice(0, separator);
      const page = pageRegistry.get(id);
      if (page?.resolveSection) {
        setPageSection(id, page.resolveSection(normalized.slice(separator + 1)));
        selectTab(id);
        return;
      }
      selectTab(homeTab);
      return;
    }
    const page = pageRegistry.get(normalized);
    if (page?.defaultSection !== undefined) {
      setPageSection(page.id, page.defaultSection);
    }
    selectTab(page ? page.id : homeTab);
  };

  useEffect(() => {
    let cancelled = false;
    fetchHealth()
      .then((parsed) => {
        if (!cancelled) {
          setHealth(parsed);
          setHealthError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setHealthError(err instanceof Error ? err.message : 'Unavailable');
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (auth.status === 'loading' || featuresLoading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <div className="flex items-center gap-2.5 text-xs uppercase tracking-wider text-amber">
          <Radio className="h-4 w-4 animate-pulse" aria-hidden="true" />
          <span>Checking session...</span>
        </div>
      </div>
    );
  }

  if (auth.status === 'unauthenticated' || auth.status === 'signing_in') {
    return (
      <LoginView
        appName={appName}
        appLogoUrl={appLogoUrl}
        status={auth.status}
        authUrl={auth.authUrl}
        error={auth.error}
        onSignIn={() => {
          void auth.signInWithPlex();
        }}
        onCancel={auth.cancelSignIn}
      />
    );
  }

  if (!auth.user) {
    return (
      <LoginView
        appName={appName}
        appLogoUrl={appLogoUrl}
        status="unauthenticated"
        authUrl={auth.authUrl}
        error={auth.error}
        onSignIn={() => {
          void auth.signInWithPlex();
        }}
        onCancel={auth.cancelSignIn}
      />
    );
  }

  const activePage = pageRegistry.get(activeTab);
  const pageContext: PageContext = {
    user: { id: auth.user.id, username: auth.user.username, role: auth.user.role },
    isAdmin: auth.user.role === 'admin',
    csrfToken: auth.csrfToken,
    availableFeatures: featuresState.available,
    featureKey: discoverKey,
    navigate: navigateFromView,
    refreshFeatures: featuresState.refresh,
    section: pageSections[activeTab] ?? activePage?.defaultSection,
    filter: discoverFilter,
    browse: browseRef,
    status: { available: statusAvailable, state: statusState },
    initialSearch,
    pageState,
  };

  const handleSignOut = (): void => {
    void auth.signOut();
  };

  return (
    <PreferencesProvider value={preferencesState}>
    <FeaturesProvider available={featuresState.available}>
    <DensityProvider density={preferencesState.preferences.density}>
    <div className="flex h-dvh flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Header
        appName={appName}
        appLogoUrl={appLogoUrl}
        username={auth.user.username}
        role={auth.user.role}
        navItems={navItems}
        activeTab={activeTab}
        onTabChange={selectTab}
        isMenuOpen={menuOpen}
        onToggleMenu={() => setMenuOpen((prev) => !prev)}
        onSignOut={handleSignOut}
        health={health}
        healthError={healthError}
        csrfToken={auth.csrfToken}
        userId={auth.user.id}
        availableFeatures={featuresState.available}
        onOpenAccountSection={openAccountSection}
      />

      <NavHub
        isOpen={menuOpen}
        navItems={navItems}
        onClose={() => setMenuOpen(false)}
        activeTab={activeTab}
        onTabChange={selectTab}
        appName={appName}
        username={auth.user.username}
        role={auth.user.role}
        health={health}
        healthError={healthError}
        onSignOut={handleSignOut}
      />

      {featuresState.status === 'error' && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-center gap-3 border-b border-line-subtle bg-surface px-3 py-2 font-mono text-xs text-neutral-300"
        >
          <span>Could not load which features are available</span>
          <button type="button" onClick={featuresState.retry} className="tape-deck-btn h-8 px-3 text-xs">
            Retry
          </button>
        </div>
      )}

      <main className="flex flex-1 min-h-0 flex-col overflow-hidden">
        <PageFrame scroll={false} className="pt-2.5 pb-2.5 sm:pt-4 sm:pb-4">
          {tabAllowed && activePage ? activePage.render(pageContext) : null}
        </PageFrame>
      </main>
    </div>
    </DensityProvider>
    </FeaturesProvider>
    </PreferencesProvider>
  );
}
