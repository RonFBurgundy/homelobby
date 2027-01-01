import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Radio } from 'lucide-react';
import type { HealthResponse } from '@homelobby/shared';
import { Header, NavHub, PageFrame, PageSkeleton } from './components/layout';
import {
  DISCOVER_ALL_ICON,
  discoverFeatureIds,
  filterDiscoverRegistry,
  getDefaultDiscoverRegistry,
  unavailableFilterRedirect,
} from './discover';
import type { DiscoverFilter } from './discover/filters';
import { FEATURE_IDS } from '@homelobby/shared';
import { FeaturesProvider, useFeatures } from './features';
import { LoginView } from './components/views/LoginView';
import {
  PreferencesProvider,
  useAuth,
  useHistoryLayer,
  usePreferences,
  useStatus,
} from './hooks';
import {
  DensityProvider,
  ReadOnlyBar,
  ToastProvider,
  clearBannerCache,
  prefetchBanners,
} from './components/ui';
import { TitleActionsRoot } from './actions';
import { clearOnboardingCardsCache, prefetchOnboardingCards } from './onboarding';
import { clearMusicOnboardingCache, prefetchMusicOnboarding } from './discover/providers/music';
import { fetchHealth } from './services';
import {
  HOME_ROUTE,
  applyLanding,
  formatRoute,
  initHistory,
  navigate,
  parseBrowseTarget,
  parseRoute,
  setHomeRoute,
  type BrowseRef,
  type NavRoute,
  subscribe,
} from './navigation';
import {
  createUserPageState,
  getDefaultPageRegistry,
  isTabVisible,
  landingTab,
  renderableTab,
  scheduleIdlePagePrefetch,
  visibleNavItems,
  type PageContext,
} from './pages';
import { parseGuideFromSearch } from './pages/builtin';

const ConnectedSecurityTab = lazy(() =>
  import('./components/views/account/SecurityTab').then((m) => ({
    default: m.ConnectedSecurityTab,
  })),
);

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

/** Handles `browse:<sourceId>/<entityId>` view targets while preserving entity case. */
export function tryNavigateBrowseTarget(
  target: string,
  navigateFn: (route: NavRoute) => void = navigate,
): boolean {
  const browse = parseBrowseTarget(target);
  if (!browse) return false;
  navigateFn({ tab: 'discover', filter: 'all', browse });
  return true;
}

/** How long the landing page waits for the health answer before opening on the automatic page. */
const APP_INFO_WAIT_MS = 3000;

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
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  // Health has answered, failed, or timed out: the landing page is as known as it will get.
  const [appInfoSettled, setAppInfoSettled] = useState<boolean>(false);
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
  const homeTab = landingTab(navItems, health?.landingPage);
  const discoverRegistry = useMemo(
    () => filterDiscoverRegistry(getDefaultDiscoverRegistry(), featuresState.available),
    [featuresState.available],
  );
  const hasDiscover = navItems.some((item) => item.id === 'discover');
  const discoverFilterKeys = useMemo(
    () =>
      hasDiscover
        ? [{ id: 'all', label: 'All', icon: DISCOVER_ALL_ICON }, ...discoverRegistry.filters()]
        : [],
    [hasDiscover, discoverRegistry],
  );
  // The view's provider list must not change while mounted, so a new feature set remounts it.
  const discoverKey = useMemo(
    () => [...featuresState.available].sort().join(','),
    [featuresState.available],
  );
  const [activeTab, setActiveTab] = useState<string>(() =>
    resolveInitialTab(window.location.hash, window.location.search),
  );
  const [discoverFilter, setDiscoverFilter] = useState<DiscoverFilter>(() =>
    parseRoute(window.location.hash).filter,
  );
  const [discoverSection, setDiscoverSection] = useState<string | undefined>(
    () => parseRoute(window.location.hash).section,
  );
  const [browseRef, setBrowseRef] = useState<BrowseRef | undefined>(
    () => parseRoute(window.location.hash).browse,
  );
  // True while the URL names no page (sign-in screen, post sign-in, Back to the first entry).
  const [hashless, setHashless] = useState<boolean>(() => window.location.hash === '');
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  // The section each page was last sent to (`account:music`); a page keeps it across tab switches.
  const [pageSections, setPageSections] = useState<Readonly<Record<string, string | undefined>>>({});
  const [initialSearch] = useState<string>(() => window.location.search);
  // Per-user, outlives a page's mount: what a page wants back when the user returns to it.
  const userPageStateRef = useRef(createUserPageState(userId));
  userPageStateRef.current.setUser(userId);
  const pageState = userPageStateRef.current.store;
  const appName = health?.appName ?? 'Home Lobby';
  const appLogoUrl = health?.appLogoUrl ?? null;
  const logoScale = health?.logoScale ?? 1;
  const loginArtUrl = health?.loginArtUrl ?? null;

  useEffect(() => {
    document.title = appName;
  }, [appName]);

  // Prime top-of-feed banner caches as soon as the session is authenticated so Discover
  // and library views render banners on first paint without pushing rows down.
  const prevBannerUserRef = useRef<number | null>(null);
  useEffect(() => {
    if (auth.status !== 'authenticated') {
      if (prevBannerUserRef.current !== null) {
        clearBannerCache();
        clearOnboardingCardsCache();
        clearMusicOnboardingCache();
        prevBannerUserRef.current = null;
      }
      return;
    }
    if (prevBannerUserRef.current !== null && prevBannerUserRef.current !== userId) {
      clearBannerCache();
      clearOnboardingCardsCache();
      clearMusicOnboardingCache();
    }
    prevBannerUserRef.current = userId;
    void prefetchBanners();
    void prefetchOnboardingCards('discover');
    void prefetchMusicOnboarding(userId);
  }, [auth.status, userId]);

  const lastHashRef = useRef<string>(window.location.hash);
  useHistoryLayer(menuOpen, () => setMenuOpen(false));

  useEffect(() => {
    const syncFromLocation = (): void => {
      const route = parseRoute(window.location.hash);
      setHashless(window.location.hash === '');
      setActiveTab(route.tab);
      setDiscoverFilter(route.filter);
      setDiscoverSection(route.section);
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

    // With no hash and no `?guide=` deep link the URL stays hashless until the landing page is known.
    initHistory(
      window.location.hash ||
        (parseGuideFromSearch(window.location.search) !== null ? '#/guides' : ''),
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
    // The URL names no page: wait for the landing page, then give the entry its route.
    if (hashless) {
      if (!appInfoSettled) return;
      setHomeRoute({ tab: homeTab, filter: 'all' });
      applyLanding({ tab: homeTab, filter: 'all' });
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
    hashless,
    appInfoSettled,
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
    if (tryNavigateBrowseTarget(target)) {
      setMenuOpen(false);
      return;
    }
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

  const latestRequestRef = useRef<number>(0);
  const appliedRequestRef = useRef<number>(0);
  const healthLoadedRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);

  /** Reloads the public app info; a failure keeps the last good values and an older answer never wins. */
  const refreshAppInfo = useCallback((): void => {
    latestRequestRef.current += 1;
    const requestId = latestRequestRef.current;
    fetchHealth()
      .then((parsed) => {
        if (!mountedRef.current || requestId < appliedRequestRef.current) return;
        appliedRequestRef.current = requestId;
        healthLoadedRef.current = true;
        setHealth(parsed);
        setHealthError(null);
        setAppInfoSettled(true);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        if (!healthLoadedRef.current) {
          setHealthError(err instanceof Error ? err.message : 'Unavailable');
        }
        setAppInfoSettled(true);
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    refreshAppInfo();
    // Do not hold the landing page hostage to a slow health endpoint.
    const timer = window.setTimeout(() => setAppInfoSettled(true), APP_INFO_WAIT_MS);
    return () => {
      mountedRef.current = false;
      window.clearTimeout(timer);
    };
  }, [refreshAppInfo]);

  // After first paint, prefetch the remaining visible pages one by one while idle.
  useEffect(() => {
    if (auth.status !== 'authenticated' || featuresState.status !== 'ready') {
      return undefined;
    }
    const ids = navItems
      .map((item) => item.id)
      .filter((id) => id !== activeTab);
    if (activeTab !== 'account' && !ids.includes('account')) {
      ids.push('account');
    }
    return scheduleIdlePagePrefetch(ids);
  }, [auth.status, featuresState.status, navItems, activeTab]);

  const awaitingLanding = auth.status === 'authenticated' && hashless && !appInfoSettled;
  if (auth.status === 'loading' || featuresLoading || awaitingLanding) {
    return (
      <div className="flex h-dvh items-center justify-center bg-obsidian text-ink">
        <div className="flex items-center gap-2.5 text-xs uppercase tracking-wider text-amber">
          <Radio className="h-4 w-4 animate-pulse" aria-hidden="true" />
          <span>Checking session…</span>
        </div>
      </div>
    );
  }

  if (
    auth.status === 'unauthenticated' ||
    auth.status === 'signing_in' ||
    auth.status === 'mfa_required'
  ) {
    return (
      <LoginView
        appName={appName}
        appLogoUrl={appLogoUrl}
        logoScale={logoScale}
        loginArtUrl={loginArtUrl}
        status={auth.status}
        authUrl={auth.authUrl}
        codeChallenge={auth.codeChallenge}
        error={auth.error}
        providers={auth.providers}
        providersLoading={auth.providersLoading}
        onSignIn={(providerId) => {
          void auth.signInWith(providerId);
        }}
        onCredentials={auth.signInWithCredentials}
        onCancel={auth.cancelSignIn}
        onMfaSubmit={auth.submitMfa}
      />
    );
  }

  if (!auth.user) {
    return (
      <LoginView
        appName={appName}
        appLogoUrl={appLogoUrl}
        logoScale={logoScale}
        loginArtUrl={loginArtUrl}
        status="unauthenticated"
        authUrl={auth.authUrl}
        codeChallenge={auth.codeChallenge}
        error={auth.error}
        providers={auth.providers}
        providersLoading={auth.providersLoading}
        onSignIn={(providerId) => {
          void auth.signInWith(providerId);
        }}
        onCredentials={auth.signInWithCredentials}
        onCancel={auth.cancelSignIn}
      />
    );
  }

  if (auth.mfaSetupRequired && auth.user.role === 'admin') {
    return (
      <div className="flex min-h-dvh items-start justify-center bg-obsidian p-4 text-ink">
        <div className="w-full space-y-4 sm:max-w-xl">
          <h1 className="text-base font-semibold uppercase tracking-wider">{appName}</h1>
          <Suspense fallback={<PageSkeleton />}>
            <ConnectedSecurityTab
              csrfToken={auth.csrfToken}
              required
              onSignOut={() => {
                void auth.signOut();
              }}
              onCodesSaved={() => {
                void auth.refreshSession();
              }}
            />
          </Suspense>
          <button
            type="button"
            onClick={() => {
              void auth.signOut();
            }}
            className="tape-deck-btn h-11 w-full px-4 text-xs sm:w-auto"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const activePage = pageRegistry.get(activeTab);
  // No page renders while the URL is hashless: the landing page is applied first, so Discover never mounts early.
  const shownTab = renderableTab(activeTab, hashless, navItems, pageRegistry);
  const shownPage = shownTab !== null ? pageRegistry.get(shownTab) : undefined;
  const navActiveTab = hashless ? homeTab : activeTab;
  const handleSignOut = (): void => {
    void auth.signOut();
  };

  const pageContext: PageContext = {
    user: { id: auth.user.id, username: auth.user.username, role: auth.user.role },
    isAdmin: auth.user.role === 'admin',
    csrfToken: auth.csrfToken,
    availableFeatures: featuresState.available,
    featureKey: discoverKey,
    navigate: navigateFromView,
    refreshFeatures: featuresState.refresh,
    refreshAppInfo,
    onSignOut: handleSignOut,
    section:
      activeTab === 'discover'
        ? discoverSection
        : (pageSections[activeTab] ?? activePage?.defaultSection),
    filter: discoverFilter,
    browse: browseRef,
    status: { available: statusAvailable, state: statusState },
    initialSearch,
    pageState,
  };

  return (
    <PreferencesProvider value={preferencesState}>
    <FeaturesProvider available={featuresState.available}>
    <DensityProvider density={preferencesState.preferences.density}>
    <ToastProvider>
    <TitleActionsRoot
      csrfToken={auth.csrfToken}
      userId={auth.user.id}
      username={auth.user.username}
      isAdmin={auth.user.role === 'admin'}
      navigate={navigateFromView}
    >
    <div className="flex h-dvh flex-col bg-obsidian text-ink">
      <ReadOnlyBar readOnly={health?.readOnly === true} />
      <Header
        appName={appName}
        appLogoUrl={appLogoUrl}
        logoScale={logoScale}
        username={auth.user.username}
        role={auth.user.role}
        navItems={navItems}
        discoverFilters={discoverFilterKeys}
        activeDiscoverFilter={navActiveTab === 'discover' ? (hashless ? 'all' : discoverFilter) : null}
        onDiscoverFilterChange={(filter) => {
          navigate({ tab: 'discover', filter });
          setMenuOpen(false);
        }}
        activeTab={navActiveTab}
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
        homeTab={homeTab}
      />

      <NavHub
        isOpen={menuOpen}
        navItems={navItems}
        onClose={() => setMenuOpen(false)}
        activeTab={navActiveTab}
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
          className="flex shrink-0 items-center justify-center gap-3 border-b border-line-subtle bg-surface px-3 py-2 font-mono text-xs text-ink/85"
        >
          <span>Could not load which features are available</span>
          <button type="button" onClick={featuresState.retry} className="tape-deck-btn h-8 px-3 text-xs">
            Retry
          </button>
        </div>
      )}

      <main className="flex flex-1 min-h-0 flex-col overflow-hidden">
        <PageFrame scroll={false} className="pt-2.5 pb-2.5 sm:pt-4 sm:pb-4">
          <Suspense fallback={<PageSkeleton />}>
            {shownPage ? shownPage.render(pageContext) : null}
          </Suspense>
        </PageFrame>
      </main>
    </div>
    </TitleActionsRoot>
    </ToastProvider>
    </DensityProvider>
    </FeaturesProvider>
    </PreferencesProvider>
  );
}
