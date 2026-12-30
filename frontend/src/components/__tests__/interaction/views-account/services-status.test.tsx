// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_USER_PREFERENCES,
  type ServiceItem,
  type ServiceStatusEntry,
  type StatusOverviewResponse,
  type UserPreferences,
} from '@homelobby/shared';
import { PreferencesProvider, usePreferences } from '../../../../hooks';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { ServiceCard } from '../../../views/ServiceCard';
import { ServicesView } from '../../../views/ServicesView';
import { StatusView } from '../../../views/StatusView';

const SERVICES: ServiceItem[] = [
  {
    id: 1,
    slug: 'plex',
    name: 'Plex',
    description: 'Movies and TV streaming',
    category: 'media',
    categories: ['media'],
    launchUrl: 'https://plex.example.com',
    launchLinkUsersCanSee: true,
    actionLabel: 'Open Plex',
    extraLinks: [{ label: 'Status', url: 'https://status.plex.example.com' }],
    appLinks: [],
    icon: 'film',
    visibility: 'all_users',
    sortOrder: 1,
    enabled: true,
  },
  {
    id: 2,
    slug: 'navidrome',
    name: 'Navidrome',
    description: 'Personal music server',
    category: 'music',
    categories: ['music'],
    launchUrl: 'https://music.example.com',
    launchLinkUsersCanSee: false,
    actionLabel: 'Open Music',
    extraLinks: [],
    appLinks: [],
    icon: 'music',
    visibility: 'all_users',
    sortOrder: 2,
    enabled: true,
  },
];

const STATUS_ENTRIES: ServiceStatusEntry[] = [
  {
    serviceId: 1,
    slug: 'plex',
    name: 'Plex',
    category: 'media',
    state: 'online',
    latencyMs: 18,
    statusCode: 200,
    uptime24h: 99.98,
    checkedAt: '2026-12-30T12:00:00Z',
  },
  {
    serviceId: 2,
    slug: 'navidrome',
    name: 'Navidrome',
    category: 'music',
    state: 'degraded',
    latencyMs: 450,
    statusCode: 503,
    uptime24h: 95.5,
    checkedAt: '2026-12-30T12:00:00Z',
  },
];

function ServicesViewWithPrefs({
  isAdmin,
  csrfToken,
  userId,
  statusByServiceId,
  onOpenSettings,
}: {
  isAdmin: boolean;
  csrfToken: string | null;
  userId: number;
  statusByServiceId?: ReadonlyMap<number, ServiceStatusEntry>;
  onOpenSettings?: () => void;
}) {
  const prefs = usePreferences(csrfToken, userId);
  return (
    <PreferencesProvider value={prefs}>
      <ServicesView
        isAdmin={isAdmin}
        csrfToken={csrfToken}
        userId={userId}
        statusByServiceId={statusByServiceId}
        onOpenSettings={onOpenSettings}
      />
    </PreferencesProvider>
  );
}

describe('services-status interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ServicesView & ServiceCard: filters by category/search, hides/unhides cards via PUT, and shows health LEDs', async () => {
    let currentPrefs: UserPreferences = { ...DEFAULT_USER_PREFERENCES };
    const { calls } = stubFetch({
      'GET /api/services': { services: SERVICES },
      'GET /api/account/preferences': () => currentPrefs,
      'PUT /api/account/preferences': (init?: RequestInit) => {
        const patch = JSON.parse(String(init?.body ?? '{}')) as Partial<UserPreferences>;
        currentPrefs = { ...currentPrefs, ...patch };
        return currentPrefs;
      },
    });

    const statusMap = new Map(STATUS_ENTRIES.map((e) => [e.serviceId, e]));

    const { user } = renderWithProviders(
      <ServicesViewWithPrefs
        isAdmin
        csrfToken="csrf-svc-1"
        userId={7}
        statusByServiceId={statusMap}
      />,
    );

    // Wait for services to load
    expect(await screen.findByText('Plex')).toBeTruthy();
    expect(screen.getByText('Navidrome')).toBeTruthy();

    // Verify launch link & health LEDs
    const plexLink = screen.getByRole('link', { name: 'Open Plex' }) as HTMLAnchorElement;
    expect(plexLink.href).toBe('https://plex.example.com/');
    expect(plexLink.target).toBe('_blank');
    expect(screen.getByLabelText('Online · 18 ms')).toBeTruthy();
    expect(screen.getByLabelText('Degraded · 450 ms')).toBeTruthy();
    expect(screen.getByText('LAN only')).toBeTruthy();

    // Filter by category: Music
    await user.click(screen.getByRole('button', { name: 'Music' }));
    expect(screen.queryByText('Plex')).toBeNull();
    expect(screen.getByText('Navidrome')).toBeTruthy();

    // Back to All, then filter by search
    await user.click(screen.getByRole('button', { name: 'All' }));
    const searchInput = screen.getByLabelText('Filter services');
    await user.type(searchInput, 'Plex');
    expect(screen.getByText('Plex')).toBeTruthy();
    expect(screen.queryByText('Navidrome')).toBeNull();

    // Clear search
    await user.clear(searchInput);
    expect(screen.getByText('Navidrome')).toBeTruthy();

    // Hide Plex -> sends PUT /api/account/preferences with hiddenServices: ['plex']
    await user.click(screen.getByRole('button', { name: 'Hide Plex' }));
    await waitFor(() => {
      const putCall = calls.find((c) => c.method === 'PUT' && c.path === '/api/account/preferences');
      expect(putCall).toBeDefined();
      expect(JSON.parse(String(putCall?.init?.body))).toEqual({ hiddenServices: ['plex'] });
      expect((putCall?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-svc-1');
    });
    expect(screen.queryByText('Plex')).toBeNull();

    // Toggle Show hidden (1) -> reveals Plex, then Unhide Plex
    await user.click(screen.getByRole('button', { name: 'Show hidden (1)' }));
    expect(screen.getByText('Plex')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Unhide Plex' }));
    await waitFor(() => {
      const puts = calls.filter((c) => c.method === 'PUT' && c.path === '/api/account/preferences');
      expect(puts).toHaveLength(2);
      expect(JSON.parse(String(puts[1]?.init?.body))).toEqual({ hiddenServices: [] });
    });
  });

  it('ServicesView: admin empty state opens settings, and fetch error renders alert', async () => {
    const onOpenSettings = vi.fn();
    stubFetch({
      'GET /api/services': { services: [] },
      'GET /api/account/preferences': { density: 'comfortable', hiddenServices: [] },
    });

    const { user } = renderWithProviders(
      <ServicesViewWithPrefs
        isAdmin
        csrfToken="csrf-svc-2"
        userId={7}
        onOpenSettings={onOpenSettings}
      />,
    );

    const setupBtn = await screen.findByRole('button', { name: 'Set up launchpad' });
    await user.click(setupBtn);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    // Error state
    stubFetch({
      'GET /api/services': errorResponse(500, 'Services failed'),
      'GET /api/account/preferences': { density: 'comfortable', hiddenServices: [] },
    });

    renderWithProviders(
      <ServicesViewWithPrefs isAdmin={false} csrfToken="csrf-svc-3" userId={8} />,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Services failed');
  });

  it('ServiceCard: renders offline LED and blocks unsafe launch URLs', () => {
    const unsafeService: ServiceItem = {
      ...SERVICES[0]!,
      launchUrl: 'javascript:alert(1)' as unknown as string,
    };

    renderWithProviders(
      <ServiceCard
        service={unsafeService}
        isAdmin={false}
        isHidden={false}
        statusEntry={{ ...STATUS_ENTRIES[0]!, state: 'offline', latencyMs: null }}
        showStatus
        viewerPlatform="desktop"
        onHide={vi.fn()}
        onUnhide={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Offline')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open Plex' })).toBeNull();
  });

  it('StatusView: renders overview, incident, services, and triggers onRefresh', async () => {
    const onRefresh = vi.fn(async () => {});
    const overview: StatusOverviewResponse = {
      updatedAt: '2026-12-30T12:00:00Z',
      summary: {
        overall: 'degraded',
        onlineCount: 1,
        degradedCount: 1,
        offlineCount: 0,
        unknownCount: 0,
        totalCount: 2,
      },
      uptimeProviders: [{ id: 'kuma', name: 'Uptime Kuma' }],
      incident: {
        title: 'Scheduled maintenance',
        content: 'Storage array scrub in progress.',
        style: 'warning',
        createdDate: '2026-12-30T11:30:00Z',
      },
      services: STATUS_ENTRIES,
    };

    const { user, rerender } = renderWithProviders(
      <StatusView
        overview={overview}
        loading={false}
        refreshing={false}
        error={null}
        onRefresh={onRefresh}
      />,
    );

    expect(screen.getByText('Degraded performance')).toBeTruthy();
    expect(screen.getByText('Scheduled maintenance')).toBeTruthy();
    expect(screen.getByText('Uptime Kuma')).toBeTruthy();
    expect(screen.getByText('Plex')).toBeTruthy();
    expect(screen.getByText('Navidrome')).toBeTruthy();

    const refreshBtn = screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement;
    await user.click(refreshBtn);
    expect(onRefresh).toHaveBeenCalledTimes(1);

    // Refreshing state disables button; error with overview shows toast
    rerender(
      <StatusView
        overview={overview}
        loading={false}
        refreshing
        error="Probe timeout"
        onRefresh={onRefresh}
      />,
    );
    expect((screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement).disabled).toBe(true);
    expect(await screen.findByText('Probe timeout')).toBeTruthy();

    // Error without overview shows alert
    rerender(
      <StatusView
        overview={null}
        loading={false}
        refreshing={false}
        error="Status endpoint down"
        onRefresh={onRefresh}
      />,
    );
    expect(
      screen
        .getAllByRole('alert')
        .some((el) => el.textContent?.includes('Status endpoint down')),
    ).toBe(true);
  });
});
