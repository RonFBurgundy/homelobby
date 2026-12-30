// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_USER_PREFERENCES,
  type AccountSummaryResponse,
  type AppriseSettingsResponse,
  type LocalNotificationChannelItem,
  type LocalNotificationSourceItem,
  type SeerrDiscoverPrefs,
  type UserPreferences,
} from '@homelobby/shared';
import { PreferencesProvider, usePreferences } from '../../../../hooks';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { AccountView } from '../../../views/AccountView';
import { AppriseTagsSection } from '../../../views/account/AppriseTagsSection';
import { ChannelToggles } from '../../../views/account/ChannelToggles';
import { ConnectedDisplayTab, DisplayTab } from '../../../views/account/DisplayTab';
import { SeerrDiscoveryPanel } from '../../../views/account/SeerrDiscoveryPanel';

const BASE_SUMMARY: AccountSummaryResponse = {
  user: {
    id: 7,
    plexId: null,
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  },
  quotas: [],
  integrations: {},
};

const BASE_PREFS: UserPreferences = {
  ...DEFAULT_USER_PREFERENCES,
  density: 'comfortable',
  hiddenServices: ['sonarr', 'unknown-slug'],
};

function DisplayTabWithPrefs({
  csrfToken,
  userId,
  connected = false,
}: {
  csrfToken: string | null;
  userId: number | null;
  connected?: boolean;
}) {
  const prefs = usePreferences(csrfToken, userId);
  return (
    <PreferencesProvider value={prefs}>
      {connected ? (
        <ConnectedDisplayTab csrfToken={csrfToken} userId={userId} />
      ) : (
        <DisplayTab serviceNames={new Map([['sonarr', 'Sonarr']])} />
      )}
    </PreferencesProvider>
  );
}

describe('account-shell interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('AccountView: switches tabs, refreshes account summary, and shows error alert on failure', async () => {
    let summaryCount = 0;
    const { calls } = stubFetch({
      'GET /api/account/summary': () => {
        summaryCount += 1;
        if (summaryCount === 2) {
          return errorResponse(500, 'Summary unavailable');
        }
        return BASE_SUMMARY;
      },
      'GET /api/account/totp': {
        enabled: false,
        setupPending: false,
        recoveryCodesRemaining: 0,
      },
      'GET /api/guides/config': {
        senderEmail: null,
        ereaderSendingEnabled: false,
        maxAttachmentMb: 25,
        authenticatorRecommended: false,
      },
      'GET /api/services': { services: [] },
    });

    const { user } = renderWithProviders(
      <AccountView
        active
        csrfToken="csrf-acc-1"
        userId={7}
        availableFeatures={new Set()}
      />,
    );

    // Wait for initial summary to load (Profile tab)
    expect(await screen.findByText('alice')).toBeTruthy();
    expect(calls.filter((c) => c.path === '/api/account/summary')).toHaveLength(1);

    // Switch to Display tab
    await user.click(screen.getByRole('tab', { name: /display/i }));
    expect(await screen.findByText(/layout density/i)).toBeTruthy();

    // Switch to Security tab
    await user.click(screen.getByRole('tab', { name: /security/i }));
    await waitFor(() => {
      expect(calls.some((c) => c.path === '/api/account/totp')).toBe(true);
    });

    // Click Refresh account button -> triggers error on 2nd fetch
    await user.click(screen.getByRole('button', { name: 'Refresh account' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Summary unavailable');
    expect(calls.filter((c) => c.path === '/api/account/summary')).toHaveLength(2);
  });

  it('DisplayTab & ConnectedDisplayTab: changes density, unhides service, and rolls back on error', async () => {
    let failNextPut = false;
    const { calls } = stubFetch({
      'GET /api/account/preferences': BASE_PREFS,
      'GET /api/services': {
        services: [
          {
            id: 1,
            slug: 'sonarr',
            name: 'Sonarr TV',
            description: '',
            category: 'media',
            categories: ['media'],
            launchUrl: 'https://sonarr.example.com',
            launchLinkUsersCanSee: true,
            actionLabel: 'Open',
            extraLinks: [],
            appLinks: [],
            icon: 'tv',
            visibility: 'all_users',
            sortOrder: 1,
            enabled: true,
          },
        ],
      },
      'PUT /api/account/preferences': (init?: RequestInit) => {
        if (failNextPut) {
          return errorResponse(500, 'Prefs save failed');
        }
        const patch = JSON.parse(String(init?.body ?? '{}')) as Partial<UserPreferences>;
        return { ...BASE_PREFS, ...patch };
      },
    });

    const { user } = renderWithProviders(
      <DisplayTabWithPrefs csrfToken="csrf-disp-1" userId={7} connected />,
    );

    // ConnectedDisplayTab resolves 'sonarr' -> 'Sonarr TV' and falls back to 'unknown-slug'
    expect(await screen.findByText('Sonarr TV')).toBeTruthy();
    expect(screen.getByText('unknown-slug')).toBeTruthy();

    // Switch density to Compact
    const compactRadio = screen.getByRole('radio', { name: /compact/i }) as HTMLInputElement;
    await user.click(compactRadio);

    await waitFor(() => {
      const putCall = calls.find((c) => c.method === 'PUT' && c.path === '/api/account/preferences');
      expect(putCall).toBeDefined();
      expect(JSON.parse(String(putCall?.init?.body))).toEqual({ density: 'compact' });
      expect((putCall?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-disp-1');
    });
    expect(compactRadio.checked).toBe(true);

    // Unhide Sonarr TV
    await user.click(screen.getByRole('button', { name: 'Unhide Sonarr TV' }));
    await waitFor(() => {
      const puts = calls.filter((c) => c.method === 'PUT' && c.path === '/api/account/preferences');
      expect(puts).toHaveLength(2);
      expect(JSON.parse(String(puts[1]?.init?.body))).toEqual({ hiddenServices: ['unknown-slug'] });
    });
    await waitFor(() => expect(screen.queryByText('Sonarr TV')).toBeNull());

    // Error on PUT rolls back and shows toast error
    failNextPut = true;
    await user.click(screen.getByRole('button', { name: 'Unhide unknown-slug' }));
    expect(await screen.findByText('Prefs save failed')).toBeTruthy();
    expect(screen.getByText('unknown-slug')).toBeTruthy();
  });

  it('DisplayTab: renders empty hidden services state', () => {
    renderWithProviders(
      <PreferencesProvider
        value={{
          preferences: DEFAULT_USER_PREFERENCES,
          loading: false,
          error: null,
          setDensity: vi.fn(),
          hideService: vi.fn(),
          unhideService: vi.fn(),
        }}
      >
        <DisplayTab />
      </PreferencesProvider>,
    );

    expect(screen.getByText("You haven't hidden any services.")).toBeTruthy();
  });

  it('ChannelToggles: toggles available switches, disables unavailable channels, and shows errors', async () => {
    const onToggle = vi.fn();
    const sources: LocalNotificationSourceItem[] = [
      {
        source: 'books',
        label: 'Books',
        emailDefault: true,
        emailEnabled: false,
        channels: { apprise: true, email: false },
      },
    ];
    const channels: LocalNotificationChannelItem[] = [
      { id: 'apprise', label: 'Apprise', prefKey: 'notificationApprise', available: true },
      { id: 'email', label: 'Email', prefKey: 'notificationEmail', available: false },
    ];

    const { user, rerender } = renderWithProviders(
      <ChannelToggles
        heading="Notification channels"
        sources={sources}
        channels={channels}
        disabled={false}
        error={null}
        onToggle={onToggle}
      />,
    );

    const inAppSwitch = screen.getByRole('switch', { name: /apprise for books/i }) as HTMLInputElement;
    const emailSwitch = screen.getByRole('switch', { name: /email for books/i }) as HTMLInputElement;

    expect(inAppSwitch.checked).toBe(true);
    expect(emailSwitch.disabled).toBe(true);
    expect(screen.getByText(/Email is not configured on this server/)).toBeTruthy();

    await user.click(inAppSwitch);
    expect(onToggle).toHaveBeenCalledWith('books', channels[0], false);

    rerender(
      <ChannelToggles
        heading="Notification channels"
        sources={sources}
        channels={channels}
        disabled={false}
        error="Channel update failed"
        onToggle={onToggle}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('Channel update failed');
  });

  it('AppriseTagsSection: toggles tag, sends PUT with CSRF, and handles load/save errors', async () => {
    let failPut = false;
    const { calls } = stubFetch({
      'GET /api/account/notifications/apprise': {
        available: true,
        tags: [
          { tag: 'media', adminOnly: false },
          { tag: 'ops', adminOnly: true },
        ],
        selected: ['media'],
      } satisfies AppriseSettingsResponse,
      'PUT /api/account/notifications/apprise': (init?: RequestInit) => {
        if (failPut) return errorResponse(500, 'Apprise save error');
        const body = JSON.parse(String(init?.body ?? '{}')) as { tags: string[] };
        return {
          available: true,
          tags: [
            { tag: 'media', adminOnly: false },
            { tag: 'ops', adminOnly: true },
          ],
          selected: body.tags,
        } satisfies AppriseSettingsResponse;
      },
    });

    const { user } = renderWithProviders(<AppriseTagsSection csrfToken="csrf-app-1" />);

    const opsToggle = await screen.findByRole('checkbox', { name: /ops/i });
    expect(screen.getByText('(admins only)')).toBeTruthy();

    await user.click(opsToggle);
    await waitFor(() => {
      const putCall = calls.find(
        (c) => c.method === 'PUT' && c.path === '/api/account/notifications/apprise',
      );
      expect(putCall).toBeDefined();
      expect(JSON.parse(String(putCall?.init?.body))).toEqual({ tags: ['media', 'ops'] });
      expect((putCall?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-app-1');
    });

    // Save error triggers toast
    failPut = true;
    await waitFor(() => expect((opsToggle as HTMLInputElement).disabled).toBe(false));
    await user.click(opsToggle);
    expect(await screen.findByText('Apprise save error')).toBeTruthy();
  });

  it('AppriseTagsSection: renders alert when initial fetch fails', async () => {
    stubFetch({
      'GET /api/account/notifications/apprise': errorResponse(502, 'Apprise unreachable'),
    });

    renderWithProviders(<AppriseTagsSection csrfToken="csrf-app-2" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Apprise unreachable');
  });

  it('SeerrDiscoveryPanel: edits region/language, submits PUT with CSRF, and handles errors', async () => {
    let failPut = false;
    const { calls } = stubFetch({
      'GET /api/account/seerr/discover-prefs': {
        region: 'US',
        originalLanguage: 'en',
      } satisfies SeerrDiscoverPrefs,
      'PUT /api/account/seerr/discover-prefs': (init?: RequestInit) => {
        if (failPut) return errorResponse(500, 'Save failed');
        return JSON.parse(String(init?.body ?? '{}')) as SeerrDiscoverPrefs;
      },
    });

    const { user } = renderWithProviders(
      <SeerrDiscoveryPanel
        data={{}}
        csrfToken="csrf-seerr-disc"
        userId={7}
        reload={vi.fn()}
        notify={vi.fn()}
        updateData={vi.fn()}
      />,
    );

    const regionInput = screen.getByLabelText('Region') as HTMLInputElement;
    const langSelect = screen.getByLabelText('Original language') as HTMLSelectElement;
    await waitFor(() => {
      expect(regionInput.value).toBe('US');
      expect(langSelect.value).toBe('en');
    });

    await user.clear(regionInput);
    await user.type(regionInput, 'JP');
    await user.selectOptions(langSelect, 'ja');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const putCall = calls.find(
        (c) => c.method === 'PUT' && c.path === '/api/account/seerr/discover-prefs',
      );
      expect(putCall).toBeDefined();
      expect(JSON.parse(String(putCall?.init?.body))).toEqual({
        region: 'JP',
        originalLanguage: 'ja',
      });
      expect((putCall?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe(
        'csrf-seerr-disc',
      );
    });
    expect(await screen.findByText('Saved')).toBeTruthy();

    // Error on save shows error toast
    failPut = true;
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Could not save discovery settings')).toBeTruthy();
  });

  it('SeerrDiscoveryPanel: shows unavailable message when initial GET fails', async () => {
    stubFetch({
      'GET /api/account/seerr/discover-prefs': errorResponse(503, 'Unavailable'),
    });

    renderWithProviders(
      <SeerrDiscoveryPanel
        data={{}}
        csrfToken="csrf-seerr-disc"
        userId={7}
        reload={vi.fn()}
        notify={vi.fn()}
        updateData={vi.fn()}
      />,
    );

    expect(
      await screen.findByText('Discovery settings are unavailable for your account.'),
    ).toBeTruthy();
  });
});
