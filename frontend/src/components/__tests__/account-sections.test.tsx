import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Sparkles } from 'lucide-react';
import type { AccountSummaryResponse } from '@homelobby/shared';
import {
  ACCOUNT_SECTION_DISPLAY,
  ACCOUNT_SECTION_EREADERS,
  ACCOUNT_SECTION_MUSIC,
  ACCOUNT_SECTION_NOTIFICATIONS,
  ACCOUNT_SECTION_PROFILE,
  createDefaultAccountSections,
  type AccountSectionRenderProps,
} from '../../account';
import { FEATURE_IDS } from '@homelobby/shared';
import { fetchAccountData, type AccountFetchers } from '../../hooks/useAccount';
import { AccountView } from '../views/AccountView';
import { NotificationsTab } from '../views/account/NotificationsTab';
import { ALL_FEATURES } from './all-features';
import { ProfileTab } from '../views/account/ProfileTab';

const SUMMARY: AccountSummaryResponse = {
  user: { id: 1, plexId: 'p', username: 'alice', email: null, thumb: null, role: 'user' },
  seerr: { configured: false, quota: null, notifications: null },
  trackseerr: {
    configured: false,
    requiresUserAuth: false,
    accountLinked: false,
    quota: null,
    autoApprove: null,
    username: null,
    role: null,
    scrobbles: null,
    location: null,
  },
  localQuotas: [],
  quotas: [],
};

describe('account section registry', () => {
  it('registers the five built-in sections in order', () => {
    const registry = createDefaultAccountSections();
    expect(registry.list(SUMMARY, ALL_FEATURES).map((d) => d.id)).toEqual([
      ACCOUNT_SECTION_PROFILE,
      ACCOUNT_SECTION_NOTIFICATIONS,
      ACCOUNT_SECTION_MUSIC,
      ACCOUNT_SECTION_EREADERS,
      ACCOUNT_SECTION_DISPLAY,
    ]);
    expect(registry.get(ACCOUNT_SECTION_DISPLAY)?.standalone).toBe(true);
  });

  it('shows a fake section with no core edits, honouring order and isVisible', () => {
    const registry = createDefaultAccountSections();
    registry.register({
      id: 'fakeflix',
      label: 'Fakeflix',
      icon: Sparkles,
      order: 15,
      render: () => <p>fakeflix settings</p>,
    });
    registry.register({
      id: 'hidden',
      label: 'Hidden',
      icon: Sparkles,
      order: 16,
      isVisible: (s) => s?.user.role === 'admin',
      render: () => null,
    });
    expect(registry.list(SUMMARY, ALL_FEATURES).map((d) => d.id).slice(0, 3)).toEqual([
      ACCOUNT_SECTION_PROFILE,
      'fakeflix',
      ACCOUNT_SECTION_NOTIFICATIONS,
    ]);
    expect(registry.list(SUMMARY, ALL_FEATURES).some((d) => d.id === 'hidden')).toBe(false);
    const def = registry.get('fakeflix');
    const props = { summary: SUMMARY, csrfToken: null, userId: 1 } as unknown as AccountSectionRenderProps;
    expect(renderToStaticMarkup(<>{def?.render(props)}</>)).toContain('fakeflix settings');
    expect(() => registry.register({ ...def!, order: 1 })).toThrow(/already/);
  });
});

describe('ProfileTab generic quotas', () => {
  it('renders arbitrary native and local groups with notes and fallback icon', () => {
    const html = renderToStaticMarkup(
      <ProfileTab
        summary={{
          ...SUMMARY,
          quotas: [
            {
              integration: 'fakeflix',
              label: 'Fakeflix',
              source: 'native',
              buckets: [
                {
                  kind: 'episodes',
                  label: 'Episodes',
                  note: 'Auto-approved',
                  bucket: { limit: 4, days: 7, used: 1, remaining: 3, restricted: false },
                },
              ],
            },
          ],
        }}
      />,
    );
    expect(html).toContain('Fakeflix Quotas');
    expect(html).toContain('1 / 4 7d');
    expect(html).toContain('Auto-approved');
  });
});

describe('feature-gated account sections', () => {
  const ids = (available: ReadonlySet<string>): string[] =>
    createDefaultAccountSections()
      .list(SUMMARY, available)
      .map((d) => d.id);

  it.each([
    ['no features (Plex only)', new Set<string>(), ['profile', 'notifications', 'display']],
    ['music', new Set([FEATURE_IDS.music]), ['profile', 'notifications', 'music', 'display']],
    [
      'ereader_delivery',
      new Set([FEATURE_IDS.ereaderDelivery]),
      ['profile', 'notifications', 'ereaders', 'display'],
    ],
    ['movies_tv', new Set([FEATURE_IDS.moviesTv]), ['profile', 'notifications', 'display']],
    ['books', new Set([FEATURE_IDS.books]), ['profile', 'notifications', 'display']],
  ])('lists the right sections with %s', (_name, available, expected) => {
    expect(ids(available)).toEqual(expected);
  });

  it('shows a fake section requiring "comics" only when comics is available', () => {
    const registry = createDefaultAccountSections();
    registry.register({
      id: 'comics',
      label: 'Comics',
      icon: Sparkles,
      order: 35,
      requiresAnyFeature: ['comics'],
      render: () => <p>comics settings</p>,
    });
    expect(registry.list(SUMMARY, new Set<string>()).some((d) => d.id === 'comics')).toBe(false);
    expect(registry.list(SUMMARY, new Set(['comics'])).some((d) => d.id === 'comics')).toBe(true);
  });

  it('opens Profile for a deep link to a hidden section', () => {
    const html = renderToStaticMarkup(
      <AccountView
        active={false}
        csrfToken={null}
        userId={1}
        availableFeatures={new Set<string>()}
        initialSection={ACCOUNT_SECTION_MUSIC}
      />,
    );
    expect(html).not.toContain('Music &amp; Concerts');
    expect(html).not.toContain('e-Readers');
    expect(html).toContain('data-active="true"');
    const active = html.match(/data-active="true"[^>]*>(?:(?!<\/button>).)*/)?.[0] ?? '';
    expect(active).toContain('Profile');
  });
});

describe('account tabs hide unconfigured integrations', () => {
  const noop = (): Promise<boolean> => Promise.resolve(true);
  const notificationsProps = {
    seerrConfigured: false,
    seerrNotifications: null,
    trackseerrConfigured: false,
    trackseerrRequiresAuth: false,
    notificationPrefs: [],
    notificationPrefsRequiresAuth: false,
    notificationChannels: [],
    notificationChannelsRequiresAuth: false,
    saving: false,
    csrfToken: null,
    onSaveSeerr: noop,
    onSaveTrackseerrPrefs: noop,
    onAddChannel: noop,
    onRemoveChannel: noop,
    onTestChannel: () => Promise.resolve(null),
  };

  it('renders no "not configured" block in Notifications', () => {
    const html = renderToStaticMarkup(<NotificationsTab {...notificationsProps} />);
    expect(html).not.toContain('not configured');
    expect(html).not.toContain('Seerr');
    expect(html).not.toContain('TrackSeerr');
  });

  it('still explains a configured integration that needs the user to act', () => {
    const html = renderToStaticMarkup(
      <NotificationsTab
        {...notificationsProps}
        trackseerrConfigured={true}
        trackseerrRequiresAuth={true}
        seerrConfigured={true}
      />,
    );
    expect(html).toContain('Music (TrackSeerr)');
    expect(html).toContain('Movies &amp; TV (Seerr)');
    expect(html).toContain('Seerr notification settings are unavailable for your account.');
  });

  it('renders no TrackSeerr status block in Profile when unconfigured', () => {
    const html = renderToStaticMarkup(<ProfileTab summary={SUMMARY} />);
    expect(html).not.toContain('not configured');
    expect(html).not.toContain('TrackSeerr Music Status');
    const linked = renderToStaticMarkup(
      <ProfileTab
        summary={{
          ...SUMMARY,
          trackseerr: { ...SUMMARY.trackseerr, configured: true, requiresUserAuth: true },
        }}
      />,
    );
    expect(linked).toContain('TrackSeerr Music Status');
    expect(linked).toContain('require a non-admin Plex gateway user');
  });
});

describe('account data fetching', () => {
  function fetchers(): AccountFetchers & Record<keyof AccountFetchers, ReturnType<typeof vi.fn>> {
    return {
      summary: vi.fn(async () => SUMMARY),
      notificationPrefs: vi.fn(async () => ({ configured: false, items: [] })),
      notificationChannels: vi.fn(async () => ({ configured: false, items: [] })),
      ereaderSettings: vi.fn(async () => ({ devices: [], smtpConfigured: false })),
    } as never;
  }

  it('does not request e-reader settings while that section is hidden', async () => {
    const f = fetchers();
    const [, , , ereader] = await fetchAccountData({ loadEreaders: false }, f);
    expect(f.ereaderSettings).not.toHaveBeenCalled();
    expect(ereader).toEqual({ status: 'fulfilled', value: null });
    // Music is not switched off here, so the TrackSeerr notification fetches still run.
    expect(f.summary).toHaveBeenCalledTimes(1);
    expect(f.notificationPrefs).toHaveBeenCalledTimes(1);
    expect(f.notificationChannels).toHaveBeenCalledTimes(1);
  });

  it('does not request the TrackSeerr notification settings while music is unavailable', async () => {
    const f = fetchers();
    const [summary, prefs, channels] = await fetchAccountData(
      { loadEreaders: true, loadMusicNotifications: false },
      f,
    );
    expect(f.notificationPrefs).not.toHaveBeenCalled();
    expect(f.notificationChannels).not.toHaveBeenCalled();
    expect(f.summary).toHaveBeenCalledTimes(1);
    expect(summary?.status).toBe('fulfilled');
    expect(prefs).toEqual({
      status: 'fulfilled',
      value: { configured: false, requiresUserAuth: false, items: [] },
    });
    expect(channels).toEqual({
      status: 'fulfilled',
      value: { configured: false, requiresUserAuth: false, items: [] },
    });
  });

  it('requests e-reader settings while that section is visible', async () => {
    const f = fetchers();
    await fetchAccountData({ loadEreaders: true }, f);
    expect(f.ereaderSettings).toHaveBeenCalledTimes(1);
  });
});
