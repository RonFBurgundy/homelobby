import { useEffect, useState } from 'react';
import { LogOut, Menu, X } from 'lucide-react';
import type { AccountSection } from '../views/AccountView';
import type { HealthResponse } from '@homelobby/shared';
import type { PageDef, PageGroup } from '../../pages/types';
import { prefetchPage } from '../../pages/lazy';
import { NotificationBell, NotificationPollProvider } from './NotificationBell';

/** A registered page id. */
export type NavTab = string;

export type NavGroup = PageGroup;

/** What the menus render: a registered page. */
export type NavItemConfig = PageDef;

/** Past this many media pages the desktop bar scrolls inside itself instead of overflowing. */
const DESKTOP_BAR_FIT = 5;

export interface HeaderProps {
  appName: string;
  appLogoUrl: string | null;
  logoScale?: number;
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
  /** The landing tab the app opens on; the logo and home shortcut go here. */
  homeTab: string;
}

/**
 * Sticky Obsidian header with desktop transport bay and compact 4-key mobile shortcut bar.
 */
export function Header({
  appName,
  appLogoUrl,
  logoScale = 1,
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
  homeTab,
}: HeaderProps): JSX.Element {
  const [logoFailed, setLogoFailed] = useState<boolean>(false);
  const menuItems = navItems.filter((item) => !item.hiddenFromMenu);
  const mediaItems = menuItems.filter((item) => item.group === 'media');
  const mobileItems = menuItems.filter((item) => item.mobile === true);

  useEffect(() => {
    setLogoFailed(false);
  }, [appLogoUrl]);

  const roleChipClass =
    role === 'admin'
      ? 'border-amber/40 bg-amber/10 text-amber'
      : 'border-line bg-elevated text-ink/85';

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
        className="h-7 w-7 rounded-ctl object-contain"
        style={{ transform: `scale(${logoScale})` }}
      />
    ) : (
      <img src="/logo-mark.svg" alt="" aria-hidden="true" className="h-7 w-7 object-contain" />
    );

  return (
    <NotificationPollProvider
      csrfToken={csrfToken}
      userId={userId}
      availableFeatures={availableFeatures}
    >
      <header className="sticky top-0 z-40 w-full shrink-0 border-b border-line-subtle bg-obsidian/95 backdrop-blur-md pt-safe">
      <div className="mx-auto flex h-[52px] max-w-7xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 md:h-16">
        {/* Desktop Brand */}
        <button
          type="button"
          onClick={() => onTabChange(homeTab)}
          onPointerEnter={() => {
            void prefetchPage(homeTab);
          }}
          onFocus={() => {
            void prefetchPage(homeTab);
          }}
          aria-label={`${appName} Home`}
          title={`${appName} Home`}
          className="hidden shrink-0 select-none items-center gap-2.5 rounded-ctl transition-opacity hover:opacity-90 active:translate-y-[1px] md:flex"
        >
          <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-ctl border border-line-subtle bg-surface">
            {brandMark}
          </div>
          <span className="hidden font-mono text-sm font-bold uppercase tracking-wider text-ink lg:inline">
            {appName}
          </span>
        </button>

        {/* Mobile Brand Key */}
        <button
          type="button"
          onClick={() => onTabChange(homeTab)}
          onPointerEnter={() => {
            void prefetchPage(homeTab);
          }}
          onFocus={() => {
            void prefetchPage(homeTab);
          }}
          aria-label={`${appName} Home`}
          title={`${appName} Home`}
          className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-ctl border border-line-subtle bg-surface transition-all hover:border-line active:translate-y-[1px] md:hidden"
        >
          {brandMark}
        </button>

        {/* Desktop Transport Bay (media-first pages) */}
        <nav aria-label="Primary navigation" className="hidden min-w-0 items-center md:flex">
          <div
            className={`tape-transport-bay items-center gap-1 p-1 ${mediaItems.length > 0 ? 'flex' : 'hidden'} ${
              mediaItems.length > DESKTOP_BAR_FIT ? 'max-w-full overflow-x-auto' : ''
            }`}
          >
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
                  onPointerEnter={() => {
                    void prefetchPage(item.id);
                  }}
                  onFocus={() => {
                    void prefetchPage(item.id);
                  }}
                  title={item.label}
                  className="tape-deck-btn h-9 px-3 text-xs"
                >
                  {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
                  <item.icon className="h-4 w-4" aria-hidden="true" />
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
                  onPointerEnter={() => {
                    void prefetchPage(item.id);
                  }}
                  onFocus={() => {
                    void prefetchPage(item.id);
                  }}
                  title={item.label}
                  className="tape-deck-btn h-9 w-10 shrink-0 p-0"
                >
                  {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
                  <item.icon className="h-4 w-4" aria-hidden="true" />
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
            onPointerEnter={() => {
              void prefetchPage('account');
            }}
            onFocus={() => {
              void prefetchPage('account');
            }}
            aria-label={`Account settings for ${username}`}
            aria-current={activeTab === 'account' ? 'page' : undefined}
            data-active={activeTab === 'account'}
            title="Account & Settings"
            className={`hidden items-center gap-2 rounded-ctl border px-2.5 py-1.5 transition-all lg:flex ${
              activeTab === 'account'
                ? 'border-amber/60 bg-amber/10 shadow-led-amber-soft'
                : 'border-line-subtle bg-card hover:border-line hover:bg-elevated'
            }`}
          >
            <span className="font-mono text-xs font-medium text-ink/90">{username}</span>
            <span
              className={`rounded-ctl border px-1.5 py-0.5 font-mono text-micro font-semibold uppercase tracking-wider ${roleChipClass}`}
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
              <Menu className="h-4 w-4 text-ink/85" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            title="Sign out"
            className="tape-deck-btn h-9 w-9 p-0"
          >
            <LogOut className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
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
              <Menu className="h-4 w-4 text-ink/85" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
      </header>
    </NotificationPollProvider>
  );
}
