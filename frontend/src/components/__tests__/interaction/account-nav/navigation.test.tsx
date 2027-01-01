// @vitest-environment happy-dom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultPageRegistry } from '../../../../pages';
import { renderWithProviders, stubFetch } from '../../../../test/dom';
import { Header, NavHub } from '../../../layout';
import { OverflowMenu } from '../../../ui/OverflowMenu';
import { ALL_FEATURES } from '../../all-features';

const NAV_ITEMS = createDefaultPageRegistry()
  .list()
  .filter((page) => !page.hiddenFromMenu);

describe('Header, NavHub, and OverflowMenu interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Header: tabs navigate, brand navigates home, account chip opens account, menu toggles, sign out calls handler', async () => {
    stubFetch({
      'GET /api/account/notifications/unread-count': { unread: 0 },
      'GET /api/account/trackseerr/notifications/unread-count': { configured: true, unread: 0 },
    });

    const onTabChange = vi.fn();
    const onToggleMenu = vi.fn();
    const onSignOut = vi.fn();

    const { user } = renderWithProviders(
      <Header
        appName="Home Lobby"
        appLogoUrl={null}
        username="alice"
        role="admin"
        navItems={NAV_ITEMS}
        discoverFilters={[]}
        activeDiscoverFilter={null}
        onDiscoverFilterChange={vi.fn()}
        activeTab="discover"
        onTabChange={onTabChange}
        isMenuOpen={false}
        onToggleMenu={onToggleMenu}
        onSignOut={onSignOut}
        health={{
          status: 'ok',
          service: 'homelobby',
          appName: 'Home Lobby',
          appLogoUrl: null,
          loginArtUrl: null,
          logoScale: 1,
          landingPage: null,
          version: '0.1.5',
          timestamp: '2026-12-30T00:00:00Z',
          readOnly: false,
        }}
        healthError={null}
        csrfToken="csrf-nav-1"
        userId={1}
        availableFeatures={ALL_FEATURES}
        onOpenAccountSection={vi.fn()}
        homeTab="discover"
      />,
    );

    const primaryNavs = screen.getAllByRole('navigation', { name: 'Primary navigation' });
    const desktopNav = within(primaryNavs[0]!);
    const activeTabBtn = desktopNav.getByRole('button', { name: 'Discover' });
    expect(activeTabBtn.getAttribute('aria-current')).toBe('page');

    await user.click(desktopNav.getByRole('button', { name: 'Issues' }));
    expect(onTabChange).toHaveBeenCalledWith('issues');

    await user.click(screen.getAllByRole('button', { name: 'Home Lobby Home' })[0]!);
    expect(onTabChange).toHaveBeenCalledWith('discover');

    await user.click(screen.getByRole('button', { name: 'Account settings for alice' }));
    expect(onTabChange).toHaveBeenCalledWith('account');

    await user.click(screen.getAllByRole('button', { name: 'Open navigation menu' })[0]!);
    expect(onToggleMenu).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('NavHub: navigates and closes on item click, closes on Escape and outside backdrop click, and signs out', async () => {
    const onClose = vi.fn();
    const onTabChange = vi.fn();
    const onSignOut = vi.fn();

    const { user, rerender } = renderWithProviders(
      <NavHub
        isOpen={false}
        navItems={NAV_ITEMS}
        onClose={onClose}
        activeTab="discover"
        onTabChange={onTabChange}
        appName="Home Lobby"
        username="alice"
        role="admin"
        health={null}
        healthError={null}
        onSignOut={onSignOut}
      />,
    );

    expect(screen.queryByRole('dialog', { name: 'Navigation menu' })).toBeNull();

    rerender(
      <NavHub
        isOpen={true}
        navItems={NAV_ITEMS}
        onClose={onClose}
        activeTab="discover"
        onTabChange={onTabChange}
        appName="Home Lobby"
        username="alice"
        role="admin"
        health={null}
        healthError={null}
        onSignOut={onSignOut}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Navigation menu' });
    expect(dialog).toBeTruthy();

    // Press Escape -> calls onClose
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Click outside backdrop -> calls onClose
    const backdrop = dialog.querySelector('[aria-hidden="true"]');
    expect(backdrop).not.toBeNull();
    await user.click(backdrop as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(2);

    // Click a nav item -> navigates and closes
    await user.click(within(dialog).getByRole('button', { name: /Upgrades/i }));
    expect(onTabChange).toHaveBeenCalledWith('upgrades');
    expect(onClose).toHaveBeenCalledTimes(3);

    // Click account footer card -> navigates to account and closes
    await user.click(within(dialog).getByRole('button', { name: 'Open account settings for alice' }));
    expect(onTabChange).toHaveBeenCalledWith('account');
    expect(onClose).toHaveBeenCalledTimes(4);

    // Click Sign out -> closes and calls onSignOut
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }));
    expect(onClose).toHaveBeenCalledTimes(5);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('OverflowMenu: opens menu, navigates items, runs item and closes, closes on Escape and outside click', async () => {
    const onFirst = vi.fn();
    const onSecond = vi.fn();

    const { user } = renderWithProviders(
      <div>
        <button type="button">Outside target</button>
        <OverflowMenu
          label="More actions"
          items={[
            { key: 'edit', label: 'Edit item', onSelect: onFirst },
            { key: 'delete', label: 'Delete item', variant: 'danger', onSelect: onSecond },
          ]}
        />
      </div>,
    );

    const trigger = screen.getByRole('button', { name: 'More actions' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    // Open and run an item -> closes menu
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const menu = await screen.findByRole('menu', { name: 'More actions' });
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete item' }));
    expect(onSecond).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole('menu', { name: 'More actions' })).toBeNull();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    // Reopen and close with Escape
    await user.click(trigger);
    expect(await screen.findByRole('menu', { name: 'More actions' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('menu', { name: 'More actions' })).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);

    // Reopen and close with outside click
    await user.click(trigger);
    expect(await screen.findByRole('menu', { name: 'More actions' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Outside target' }));
    await waitFor(() => {
      expect(screen.queryByRole('menu', { name: 'More actions' })).toBeNull();
    });
  });
});
