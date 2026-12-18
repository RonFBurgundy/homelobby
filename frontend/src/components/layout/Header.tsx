import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Compass,
  HeartHandshake,
  LifeBuoy,
  Inbox,
  LogOut,
  Menu,
  Music,
  SlidersHorizontal,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { AccountSection } from '../views/AccountView';
import { FEATURE_IDS, type HealthResponse } from '@homelobby/shared';
import { isFeatureMet, type FeatureRequirement } from '../../features/availability';
import { NotificationBell } from './NotificationBell';

export type NavTab =
  | 'discover'
  | 'music'
  | 'books'
  | 'requests'
  | 'issues'
  | 'account'
  | 'services'
  | 'status'
  | 'stats'
  | 'upgrades'
  | 'guides'
  | 'settings';

export type NavGroup = 'media' | 'homelab';

export interface NavItemConfig extends FeatureRequirement {
  readonly id: NavTab;
  readonly label: string;
  readonly description: string;
  readonly group: NavGroup;
  /** Shown only while the Discover registry's feature ids (`mediaFeatureIds`) have an available one. */
  readonly usesDiscoverFeatures?: boolean;
  /** Shown to admins only. Presentation only; the API enforces admin on its own. */
  readonly adminOnly?: boolean;
}

export const NAV_ITEMS: ReadonlyArray<NavItemConfig> = [
  { id: 'discover', label: 'Discover', description: 'Trending movies, TV, music & books', group: 'media', usesDiscoverFeatures: true },
  { id: 'music', label: 'Music', description: 'Playlists & concerts', group: 'media', requiresAnyFeature: [FEATURE_IDS.music] },
  { id: 'books', label: 'Books', description: 'eBooks & audiobooks library', group: 'media', requiresAnyFeature: [FEATURE_IDS.books, FEATURE_IDS.audiobooks] },
  { id: 'requests', label: 'My Requests', description: 'All your requests across every service', group: 'media', usesDiscoverFeatures: true },
  { id: 'issues', label: 'Issues', description: 'Report & track media issues', group: 'media', usesDiscoverFeatures: true, requiresAnyFeature: [FEATURE_IDS.issues] },
  { id: 'services', label: 'Services', description: 'Service directory & launchpad', group: 'homelab' },
  { id: 'status', label: 'Status', description: 'Live service health & probes', group: 'homelab', requiresAnyFeature: [FEATURE_IDS.status] },
  { id: 'stats', label: 'Stats', description: 'Plex watch history & library stats', group: 'homelab', requiresAnyFeature: [FEATURE_IDS.stats] },
  { id: 'upgrades', label: 'Upgrades', description: 'Hardware goals & support', group: 'homelab', requiresAnyFeature: [FEATURE_IDS.upgrades] },
  { id: 'guides', label: 'Guides', description: 'Set up Kindle & Kobo delivery', group: 'homelab', requiresAnyFeature: [FEATURE_IDS.ereaderDelivery] },
  { id: 'settings', label: 'Settings', description: 'Launchpad, branding & server options', group: 'homelab', adminOnly: true },
];

/**
 * The nav items the server's configured features allow. `mediaFeatureIds` is the Discover
 * registry's feature union (`discoverFeatureIds`), so a newly registered integration unlocks
 * the Discover-backed tabs without editing this list.
 */
export function visibleNavItems(
  available: ReadonlySet<string>,
  mediaFeatureIds: readonly string[],
  role: 'admin' | 'user',
): ReadonlyArray<NavItemConfig> {
  return NAV_ITEMS.filter(
    (item) =>
      (!item.adminOnly || role === 'admin') &&
      isFeatureMet(item, available) &&
      (!item.usesDiscoverFeatures ||
        isFeatureMet({ requiresAnyFeature: mediaFeatureIds }, available)),
  );
}

/** Where home actions and redirects land: Discover when visible, otherwise Services. */
export function landingTab(items: ReadonlyArray<NavItemConfig>): NavTab {
  return items.some((item) => item.id === 'discover') ? 'discover' : 'services';
}

/** The account tab is always allowed; every other tab must be among the visible items. */
export function isTabVisible(tab: NavTab, items: ReadonlyArray<NavItemConfig>): boolean {
  return tab === 'account' || items.some((item) => item.id === tab);
}
const MOBILE_TABS: ReadonlySet<NavTab> = new Set<NavTab>(['discover', 'music', 'books', 'requests']);

export function renderNavIcon(id: NavTab): JSX.Element {
  switch (id) {
    case 'discover':
      return <Sparkles className="h-4 w-4" aria-hidden="true" />;
    case 'music':
      return <Music className="h-4 w-4" aria-hidden="true" />;
    case 'books':
      return <BookOpen className="h-4 w-4" aria-hidden="true" />;
    case 'requests':
      return <Inbox className="h-4 w-4" aria-hidden="true" />;
    case 'issues':
      return <AlertTriangle className="h-4 w-4" aria-hidden="true" />;
    case 'account':
      return <User className="h-4 w-4" aria-hidden="true" />;
    case 'services':
      return <Compass className="h-4 w-4" aria-hidden="true" />;
    case 'status':
      return <Activity className="h-4 w-4" aria-hidden="true" />;
    case 'stats':
      return <BarChart3 className="h-4 w-4" aria-hidden="true" />;
    case 'upgrades':
      return <HeartHandshake className="h-4 w-4" aria-hidden="true" />;
    case 'guides':
      return <LifeBuoy className="h-4 w-4" aria-hidden="true" />;
    case 'settings':
      return <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />;
  }
}

export interface HeaderProps {
  appName: string;
  appLogoUrl: string | null;
  username: string;
  role: 'admin' | 'user';
  navItems: ReadonlyArray<NavItemConfig>;
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  isMenuOpen: boolean;
  onToggleMenu: () => void;
  onSignOut: () => void;
  health: HealthResponse | null;
  healthError: string | null;
  csrfToken: string | null;
  userId: number | null;
  /** Features the server reports as available; the inbox only polls sources that need one of these. */
  availableFeatures: ReadonlySet<string>;
  onOpenAccountSection: (section: AccountSection) => void;
}

/**
 * Sticky Obsidian header with desktop transport bay and compact 4-key mobile shortcut bar.
 */
export function Header({
  appName,
  appLogoUrl,
  username,
  role,
  navItems,
  activeTab,
  onTabChange,
  isMenuOpen,
  onToggleMenu,
  onSignOut,
  health,
  healthError,
  csrfToken,
  userId,
  availableFeatures,
  onOpenAccountSection,
}: HeaderProps): JSX.Element {
  const [logoFailed, setLogoFailed] = useState<boolean>(false);
  const mediaItems = navItems.filter((item) => item.group === 'media');
  const mobileItems = mediaItems.filter((item) => MOBILE_TABS.has(item.id));
  const homeTab = landingTab(navItems);

  useEffect(() => {
    setLogoFailed(false);
  }, [appLogoUrl]);

  const roleChipClass =
    role === 'admin'
      ? 'border-amber/40 bg-amber/10 text-amber'
      : 'border-line bg-elevated text-neutral-300';

  const healthTitle = health
    ? `API v${health.version}`
    : healthError
      ? `API Offline: ${healthError}`
      : 'Connecting to API';

  const healthDotClass = health
    ? 'bg-status-success shadow-led-success'
    : healthError
      ? 'bg-status-error'
      : 'bg-amber';

  const brandMark =
    appLogoUrl && !logoFailed ? (
      <img
        src={appLogoUrl}
        alt={`${appName} logo`}
        onError={() => setLogoFailed(true)}
        className="h-6 w-6 rounded-[3px] object-contain"
      />
    ) : (
      <img src="/logo-mark.svg" alt="" aria-hidden="true" className="h-7 w-7 object-contain" />
    );

  return (
    <header className="sticky top-0 z-40 w-full shrink-0 border-b border-line-subtle bg-obsidian/95 backdrop-blur-md pt-safe">
      <div className="mx-auto flex h-[52px] max-w-7xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 md:h-16">
        {/* Desktop Brand */}
        <button
          type="button"
          onClick={() => onTabChange(homeTab)}
          aria-label={`${appName} Home`}
          title={`${appName} Home`}
          className="hidden shrink-0 select-none items-center gap-2.5 rounded-[3px] transition-opacity hover:opacity-90 active:translate-y-[1px] md:flex"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-[3px] border border-line-subtle bg-surface">
            {brandMark}
          </div>
          <span className="hidden font-mono text-sm font-bold uppercase tracking-wider text-white lg:inline">
            {appName}
          </span>
        </button>

        {/* Mobile Brand Key */}
        <button
          type="button"
          onClick={() => onTabChange(homeTab)}
          aria-label={`${appName} Home`}
          title={`${appName} Home`}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] border border-line-subtle bg-surface transition-all hover:border-line active:translate-y-[1px] md:hidden"
        >
          {brandMark}
        </button>

        {/* Desktop Transport Bay (6 media-first tabs) */}
        <nav aria-label="Primary navigation" className="hidden items-center md:flex">
          <div className={`tape-transport-bay items-center gap-1 p-1 ${mediaItems.length > 0 ? 'flex' : 'hidden'}`}>
            {mediaItems.map((item) => {
              const engaged = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={item.label}
                  aria-current={engaged ? 'page' : undefined}
                  data-active={engaged}
                  onClick={() => onTabChange(item.id)}
                  title={item.label}
                  className="tape-deck-btn h-9 px-3 text-xs"
                >
                  {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
                  {renderNavIcon(item.id)}
                  <span className="hidden lg:inline">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Mobile Transport Bay (4 primary icon-only keys) */}
        <nav aria-label="Primary navigation" className="flex min-w-0 flex-1 justify-center md:hidden">
          <div className={`tape-transport-bay items-center gap-1 p-[2px] ${mobileItems.length > 0 ? 'flex' : 'hidden'}`}>
            {mobileItems.map((item) => {
              const engaged = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={item.label}
                  aria-current={engaged ? 'page' : undefined}
                  data-active={engaged}
                  onClick={() => onTabChange(item.id)}
                  title={item.label}
                  className="tape-deck-btn h-9 w-10 shrink-0 p-0"
                >
                  {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
                  {renderNavIcon(item.id)}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Desktop User Status & Actions */}
        <div className="hidden shrink-0 items-center gap-2 md:flex">
          <span
            className={`inline-block h-2 w-2 rounded-full ${healthDotClass}`}
            title={healthTitle}
            aria-label={healthTitle}
          />

          <button
            type="button"
            onClick={() => onTabChange('account')}
            aria-label={`Account settings for ${username}`}
            aria-current={activeTab === 'account' ? 'page' : undefined}
            data-active={activeTab === 'account'}
            title="Account & Settings"
            className={`hidden items-center gap-2 rounded-[3px] border px-2.5 py-1.5 transition-all lg:flex ${
              activeTab === 'account'
                ? 'border-amber/60 bg-amber/10 shadow-led-amber-soft'
                : 'border-line-subtle bg-card hover:border-line hover:bg-elevated'
            }`}
          >
            <span className="font-mono text-xs font-medium text-neutral-200">{username}</span>
            <span
              className={`rounded-[3px] border px-1.5 py-0.5 font-mono text-micro font-semibold uppercase tracking-wider ${roleChipClass}`}
            >
              {role}
            </span>
          </button>

          <NotificationBell
            csrfToken={csrfToken}
            userId={userId}
            availableFeatures={availableFeatures}
            onOpenNotificationSettings={() => onOpenAccountSection('notifications')}
          />

          <button
            type="button"
            onClick={onToggleMenu}
            data-active={isMenuOpen}
            aria-label={isMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={isMenuOpen}
            aria-haspopup="dialog"
            title={isMenuOpen ? 'Close menu' : 'Open menu'}
            className="tape-deck-btn h-9 w-9 p-0"
          >
            {isMenuOpen ? (
              <X className="h-4 w-4 text-amber" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4 text-neutral-300" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            title="Sign out"
            className="tape-deck-btn h-9 w-9 p-0"
          >
            <LogOut className="h-4 w-4 text-neutral-400" aria-hidden="true" />
          </button>
        </div>

        {/* Mobile Notification Bell & NavHub Menu Key */}
        <div className="flex shrink-0 items-center gap-1.5 md:hidden">
          <NotificationBell
            csrfToken={csrfToken}
            userId={userId}
            availableFeatures={availableFeatures}
            onOpenNotificationSettings={() => onOpenAccountSection('notifications')}
          />

          <button
            type="button"
            onClick={onToggleMenu}
            data-active={isMenuOpen}
            aria-label={isMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={isMenuOpen}
            aria-haspopup="dialog"
            title={isMenuOpen ? 'Close menu' : 'Open menu'}
            className="tape-deck-btn h-9 w-9 shrink-0 p-0"
          >
            {isMenuOpen ? (
              <X className="h-4 w-4 text-amber" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4 text-neutral-300" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
