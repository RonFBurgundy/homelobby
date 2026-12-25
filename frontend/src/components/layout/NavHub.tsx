import { useEffect, useRef } from 'react';
import { ChevronRight, LogOut, Settings, Shield, User as UserIcon, X } from 'lucide-react';
import type { HealthResponse } from '@homelobby/shared';
import type { PageDef, PageGroup } from '../../pages/types';
import { prefetchPage } from '../../pages/lazy';
import {
  FOCUSABLE_SELECTOR,
  lockScroll,
  nextFocusIndex,
  registerModal,
  shouldCloseOnEscape,
} from '../ui/modalCore';

export interface NavHubProps {
  isOpen: boolean;
  navItems: ReadonlyArray<PageDef>;
  onClose: () => void;
  activeTab: string;
  onTabChange: (tab: string) => void;
  appName: string;
  username: string;
  role: 'admin' | 'user';
  health: HealthResponse | null;
  healthError: string | null;
  onSignOut: () => void;
}

function HubPanel({
  navItems,
  onClose,
  activeTab,
  onTabChange,
  appName,
  username,
  role,
  health,
  healthError,
  onSignOut,
}: Omit<NavHubProps, 'isOpen'>): JSX.Element {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();
    return () => {
      opener?.focus();
    };
  }, []);

  useEffect(() => {
    const id = Symbol('nav-hub');
    const unregister = registerModal(id);
    const unlock = lockScroll(document.body);
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || !shouldCloseOnEscape(e.key, id, true)) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unlock();
      unregister();
    };
  }, [onClose]);

  const handleTrapTab = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'Tab' || !panelRef.current) return;
    const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    if (items.length === 0) return;
    const current = items.findIndex((el) => el === document.activeElement);
    const target = items[nextFocusIndex(current, items.length, e.shiftKey)];
    if (target) {
      e.preventDefault();
      target.focus();
    }
  };

  const selectSection = (tab: string): void => {
    onTabChange(tab);
    onClose();
  };

  const roleChipClass =
    role === 'admin'
      ? 'border-amber/40 bg-amber/10 text-amber'
      : 'border-line bg-elevated text-ink/85';

  const healthDotClass = health
    ? 'bg-status-success shadow-led-success'
    : healthError
      ? 'bg-status-error'
      : 'bg-amber';

  const healthLabel = health
    ? `API v${health.version}`
    : healthError
      ? 'API offline'
      : 'Connecting';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Navigation menu"
    >
      <div
        className="fixed inset-0 bg-black/80 backdrop-blur-sm transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        ref={panelRef}
        tabIndex={-1}
        onKeyDown={handleTrapTab}
        className="relative z-10 flex h-full w-full max-w-xs flex-col border-l border-line-subtle bg-obsidian shadow-2xl outline-none pt-safe pb-safe sm:max-w-sm"
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-line-subtle bg-surface px-3 py-2.5">
          <div>
            <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-ink">
              Navigation
            </h2>
            <p className="font-mono text-micro uppercase tracking-tight text-ink-secondary">
              {appName} Deck
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            title="Close"
            className="tape-deck-btn h-8 w-8 p-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Sections */}
        <nav aria-label="Drawer navigation" className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
          {(
            [
              { group: 'media', heading: 'Media' },
              { group: 'homelab', heading: 'Homelab' },
            ] as ReadonlyArray<{ readonly group: PageGroup; readonly heading: string }>
          ).map(({ group, heading }) => {
            const groupItems = navItems.filter((item) => !item.hiddenFromMenu && item.group === group);
            if (groupItems.length === 0) {
              return null;
            }
            return (
              <div key={group} className="space-y-1.5">
                <p className="px-1 font-mono text-micro font-bold uppercase tracking-widest text-ink-muted">
                  {heading}
                </p>
                {groupItems.map((item) => {
                  const isCurrent = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={isCurrent ? 'page' : undefined}
                      onClick={() => selectSection(item.id)}
                      onPointerEnter={() => {
                        void prefetchPage(item.id);
                      }}
                      onFocus={() => {
                        void prefetchPage(item.id);
                      }}
                      className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-ctl border px-2.5 py-2 text-left transition-all duration-75 ${
                        isCurrent
                          ? 'border-amber/40 bg-card shadow-[inset_0_1px_3px_rgb(var(--c-black)/0.8)]'
                          : 'border-line-subtle bg-surface hover:border-line hover:bg-elevated'
                      }`}
                    >
                      <div
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-ctl border ${
                          isCurrent
                            ? 'border-amber bg-obsidian text-amber'
                            : 'border-line bg-elevated text-ink/85'
                        }`}
                      >
                        <item.icon className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <span
                          className={`block font-mono text-xs font-bold uppercase tracking-wider ${
                            isCurrent ? 'text-amber' : 'text-ink/90'
                          }`}
                        >
                          {item.label}
                        </span>
                        <p className="truncate font-mono text-tiny text-ink-secondary">
                          {item.description}
                        </p>
                      </div>
                      {isCurrent && (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber shadow-led-amber"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Drawer Footer */}
        <div className="space-y-2.5 border-t border-line-subtle bg-obsidian p-3">
          <button
            type="button"
            onClick={() => selectSection('account')}
            onPointerEnter={() => {
              void prefetchPage('account');
            }}
            onFocus={() => {
              void prefetchPage('account');
            }}
            aria-current={activeTab === 'account' ? 'page' : undefined}
            aria-label={`Open account settings for ${username}`}
            className={`flex w-full items-center justify-between gap-2 rounded-ctl border px-2.5 py-2 text-left transition-all duration-75 ${
              activeTab === 'account'
                ? 'border-amber/40 bg-card shadow-[inset_0_1px_3px_rgb(var(--c-black)/0.8)]'
                : 'border-line-subtle bg-surface hover:border-line hover:bg-elevated'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-ctl border border-line bg-card-hover">
                <UserIcon className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-mono text-xs font-semibold text-ink">
                    {username}
                  </span>
                  {role === 'admin' && (
                    <Shield className="h-3 w-3 shrink-0 text-amber" aria-hidden="true" />
                  )}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <span
                    className={`rounded-ctl border px-1 py-0.2 font-mono text-micro font-semibold uppercase tracking-wider ${roleChipClass}`}
                  >
                    {role}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-micro text-ink-secondary">
                    <Settings className="h-2.5 w-2.5 text-ink-secondary" aria-hidden="true" />
                    <span>Account</span>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <span className={`inline-block h-2 w-2 rounded-full ${healthDotClass}`} aria-hidden="true" />
              <span className="font-mono text-micro text-ink-secondary">{healthLabel}</span>
              <ChevronRight className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onSignOut();
            }}
            className="tape-deck-btn h-10 w-full justify-center text-xs"
          >
            <LogOut className="h-4 w-4 text-status-error" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Tactile Obsidian slide-over navigation drawer; mounted only while open.
 */
export function NavHub(props: NavHubProps): JSX.Element | null {
  return props.isOpen ? <HubPanel {...props} /> : null;
}
