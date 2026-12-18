import { useEffect, useMemo, useRef, useState } from 'react';
import { Radio } from 'lucide-react';
import type { HealthResponse } from '@homelobby/shared';
import { createDefaultAccountSections } from './account';
import { createDefaultSettingsSections } from './settings';
import {
  Header,
  NavHub,
  PageFrame,
  isTabVisible,
  landingTab,
  visibleNavItems,
  type NavTab,
} from './components/layout';
import {
  discoverFeatureIds,
  filterDiscoverRegistry,
  getDefaultDiscoverRegistry,
  unavailableFilterRedirect,
} from './discover';
import { FEATURE_IDS } from '@homelobby/shared';
import { FeaturesProvider, useFeatures } from './features';
import {
  AccountView,
  BooksView,
  DiscoverView,
  GuidesView,
  IssuesView,
  LoginView,
  MyRequestsView,
  ServicesView,
  SettingsView,
  StatsView,
  StatusView,
  TrackseerrRequestsPanel,
  UpgradesView,
  type AccountSection,
  type DiscoverFilter,
  type GuideId,
} from './components/views';
import {
  PreferencesProvider,
  useAuth,
  useBooks,
  useGuidesConfig,
  useHistoryLayer,
  usePreferences,
  useStats,
  useStatus,
  useUpgrades,
} from './hooks';
import { DensityProvider } from './components/ui';
import { fetchHealth } from './services';
import {
  NAV_TABS,
  HOME_ROUTE,
  formatRoute,
  initHistory,
  navigate,
  parseRoute,
  setHomeRoute,
  type BrowseRef,
  subscribe,
} from './navigation';

export const VALID_TABS: ReadonlyArray<NavTab> = NAV_TABS;

const VALID_SETTINGS_SECTIONS: ReadonlyArray<string> = createDefaultSettingsSections().ids();

const VALID_ACCOUNT_SECTIONS: ReadonlyArray<AccountSection> = createDefaultAccountSections().ids();

export function parseGuideFromSearch(search: string): GuideId | null {
  const value = new URLSearchParams(search).get('guide')?.trim().toLowerCase();
  return value === 'kindle' || value === 'kobo' ? value : null;
}

/** Hash wins when present; otherwise a `?guide=` deep link opens the Guides tab. */
export function resolveInitialTab(hash: string, search: string): NavTab {
  if (!hash && parseGuideFromSearch(search) !== null) {
    return 'guides';
  }
  return parseTabFromHash(hash);
}

export function parseTabFromHash(hash: string): NavTab {
  return parseRoute(hash).tab;
}

export function App(): JSX.Element {
  const auth = useAuth();
  const userId = auth.user?.id ?? null;
  const preferencesState = usePreferences(auth.csrfToken, userId);
  const featuresState = useFeatures(auth.status === 'authenticated', userId);
  const statusAvailable =
    featuresState.status === 'ready' && featuresState.available.has(FEATURE_IDS.status);
  const upgradesAvailable =
    featuresState.status === 'ready' && featuresState.available.has(FEATURE_IDS.upgrades);
  const statusState = useStatus(
    auth.status === 'authenticated' && statusAvailable,
    auth.user?.role === 'admin',
    auth.csrfToken,
    userId,
  );
  const featuresLoading = auth.status === 'authenticated' && featuresState.status === 'loading';
  const navItems = useMemo(
    () =>
      visibleNavItems(
        featuresState.available,
        discoverFeatureIds(getDefaultDiscoverRegistry()),
        auth.user?.role ?? 'user',
      ),
    [featuresState.available, auth.user?.role],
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
  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    resolveInitialTab(window.location.hash, window.location.search),
  );
  const tabAllowed = isTabVisible(activeTab, navItems);
  const [discoverFilter, setDiscoverFilter] = useState<DiscoverFilter>(() =>
    parseRoute(window.location.hash).filter,
  );
  const [browseRef, setBrowseRef] = useState<BrowseRef | undefined>(
    () => parseRoute(window.location.hash).browse,
  );
  const booksState = useBooks(
    auth.status === 'authenticated' && tabAllowed && activeTab === 'books',
    auth.csrfToken,
    userId,
    {
      loadBooks: featuresState.available.has(FEATURE_IDS.books),
      loadEreaders: featuresState.available.has(FEATURE_IDS.ereaderDelivery),
    },
  );
  const statsState = useStats(
    auth.status === 'authenticated' && tabAllowed && activeTab === 'stats',
    userId,
  );
  const upgradesState = useUpgrades(
    auth.status === 'authenticated' && upgradesAvailable && tabAllowed && activeTab === 'upgrades',
    auth.user?.role === 'admin',
    auth.csrfToken,
    userId,
  );
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [settingsSection, setSettingsSection] = useState<string | undefined>(undefined);
  const [accountSection, setAccountSection] = useState<AccountSection>('profile');
  const [initialGuide] = useState<GuideId | undefined>(
    () => parseGuideFromSearch(window.location.search) ?? undefined,
  );
  const guidesState = useGuidesConfig(
    auth.status === 'authenticated' && tabAllowed && activeTab === 'guides',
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
    if (!isTabVisible(activeTab, navItems)) {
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
  ]);

  const selectTab = (tab: NavTab): void => {
    navigate({ tab: isTabVisible(tab, navItems) ? tab : homeTab, filter: 'all' });
    setMenuOpen(false);
  };

  const openAccountSection = (section: AccountSection): void => {
    setAccountSection(section);
    selectTab('account');
  };

  const openSettingsSection = (section: string | undefined): void => {
    setSettingsSection(section);
    selectTab('settings');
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
    if (normalized === 'account') {
      openAccountSection('profile');
      return;
    }
    if (normalized.startsWith('account:')) {
      const sectionRaw = normalized.slice('account:'.length);
      const section = VALID_ACCOUNT_SECTIONS.find((s) => s === sectionRaw) ?? 'profile';
      openAccountSection(section);
      return;
    }
    if (normalized.startsWith('settings:')) {
      const sectionRaw = normalized.slice('settings:'.length);
      openSettingsSection(VALID_SETTINGS_SECTIONS.find((s) => s === sectionRaw) ?? undefined);
      return;
    }
    const matchedTab = VALID_TABS.find((tab) => tab === normalized);
    selectTab(matchedTab ?? homeTab);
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
          {!tabAllowed ? null : activeTab === 'discover' ? (
            <DiscoverView
              key={discoverKey}
              availableFeatures={featuresState.available}
              active={activeTab === 'discover'}
              isAdmin={auth.user.role === 'admin'}
              csrfToken={auth.csrfToken}
              userId={auth.user.id}
              initialFilter={discoverFilter}
              browse={browseRef}
              onFilterChange={(filter) => navigate({ tab: 'discover', filter })}
              onNavigate={navigateFromView}
            />
          ) : activeTab === 'music' ? (
            <div className="h-full min-h-0 overflow-y-auto">
              <TrackseerrRequestsPanel
                active={activeTab === 'music'}
                isAdmin={auth.user.role === 'admin'}
                csrfToken={auth.csrfToken}
                userId={auth.user.id}
                onOpenAccount={() => openAccountSection('music')}
              />
            </div>
          ) : activeTab === 'books' ? (
            <BooksView
              state={booksState}
              availableFeatures={featuresState.available}
              isAdmin={auth.user.role === 'admin'}
              csrfToken={auth.csrfToken}
              userId={auth.user.id}
              onOpenAccount={() => openAccountSection('ereaders')}
            />
          ) : activeTab === 'requests' ? (
            <MyRequestsView
              key={discoverKey}
              availableFeatures={featuresState.available}
              active={activeTab === 'requests'}
              csrfToken={auth.csrfToken}
              userId={auth.user.id}
              onNavigate={navigateFromView}
            />
          ) : activeTab === 'issues' ? (
            <IssuesView
              active={activeTab === 'issues'}
              isAdmin={auth.user.role === 'admin'}
              csrfToken={auth.csrfToken}
              userId={auth.user.id}
            />
          ) : activeTab === 'account' ? (
            <AccountView
              availableFeatures={featuresState.available}
              active={activeTab === 'account'}
              csrfToken={auth.csrfToken}
              userId={auth.user.id}
              initialSection={accountSection}
              onOpenGuides={() => selectTab('guides')}
            />
          ) : activeTab === 'guides' ? (
            <GuidesView
              config={guidesState.config}
              loading={guidesState.loading}
              error={guidesState.error}
              initialGuide={initialGuide}
              onOpenAccountSection={openAccountSection}
            />
          ) : activeTab === 'settings' ? (
            <SettingsView
              availableFeatures={featuresState.available}
              csrfToken={auth.csrfToken}
              userId={auth.user.id}
              initialSection={settingsSection}
              onFeaturesChanged={featuresState.refresh}
            />
          ) : activeTab === 'services' ? (
            <ServicesView
              isAdmin={auth.user.role === 'admin'}
              csrfToken={auth.csrfToken}
              userId={auth.user.id}
              statusByServiceId={statusAvailable ? statusState.statusByServiceId : undefined}
              onOpenSettings={() => openSettingsSection('launchpad')}
            />
          ) : activeTab === 'status' ? (
            <StatusView
              overview={statusState.overview}
              loading={statusState.loading}
              refreshing={statusState.refreshing}
              error={statusState.error}
              onRefresh={statusState.refreshNow}
            />
          ) : activeTab === 'stats' ? (
            <StatsView
              stats={statsState.stats}
              loading={statsState.loading}
              refreshing={statsState.refreshing}
              error={statsState.error}
              onRefresh={statsState.refresh}
            />
          ) : (
            <UpgradesView
              isAdmin={auth.user.role === 'admin'}
              goals={upgradesState.goals}
              donationLinks={upgradesState.donationLinks}
              adminGoals={upgradesState.adminGoals}
              adminDonationLinks={upgradesState.adminDonationLinks}
              loading={upgradesState.loading}
              mutating={upgradesState.mutating}
              error={upgradesState.error}
              onLoadAdminUpgrades={upgradesState.loadAdminUpgrades}
              onCreateGoal={upgradesState.createGoal}
              onUpdateGoal={upgradesState.updateGoal}
              onDeleteGoal={upgradesState.removeGoal}
              onCreateDonation={upgradesState.createDonation}
              onUpdateDonation={upgradesState.updateDonation}
              onDeleteDonation={upgradesState.removeDonation}
            />
          )}
        </PageFrame>
      </main>
    </div>
    </DensityProvider>
    </FeaturesProvider>
    </PreferencesProvider>
  );
}
