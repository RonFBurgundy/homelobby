// @vitest-environment happy-dom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  LocalNotificationItem,
  SeerrUserNotificationSettings,
  TrackseerrNotificationChannelItem,
  TrackseerrNotificationPrefItem,
} from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { NotificationBell, NotificationPollProvider } from '../../../layout/NotificationBell';
import { SeerrNotificationsPanel } from '../../../views/account/SeerrNotificationsPanel';
import { TrackseerrNotificationsPanel } from '../../../views/account/TrackseerrNotificationsPanel';

const SEERR_DATA = {
  quota: null,
  notifications: {
    emailEnabled: true,
    discordEnabled: false,
    discordIds: null,
    telegramEnabled: false,
    webPushEnabled: false,
    notificationTypes: {},
  } satisfies SeerrUserNotificationSettings,
};

const TRACKSEERR_DATA = {
  requiresUserAuth: false,
  accountLinked: true,
  username: 'alice',
  role: 'user',
  quota: null,
  autoApprove: null,
  scrobbles: null,
  location: null,
};

const LOCAL_ITEM: LocalNotificationItem = {
  id: 7,
  source: 'books',
  sourceLabel: 'Books',
  kind: 'book_ready',
  title: 'Dune is ready',
  body: 'Available in your library.',
  link: '#/books',
  createdAt: '2026-12-10T12:00:00Z',
  readAt: null,
};

const LOCAL_ITEM_READ: LocalNotificationItem = {
  id: 8,
  source: 'books',
  sourceLabel: 'Books',
  kind: 'book_ready',
  title: 'Foundation is ready',
  body: 'Downloaded.',
  link: null,
  createdAt: '2026-12-09T12:00:00Z',
  readAt: '2026-12-09T13:00:00Z',
};

describe('SeerrNotificationsPanel, TrackseerrNotificationsPanel, and NotificationBell interactions', () => {
  afterEach(() => {
    window.location.hash = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('SeerrNotificationsPanel: toggles settings, enters Discord ID, PUTs exact body, and reports saved state', async () => {
    const notify = vi.fn();
    const updateData = vi.fn();
    const { calls } = stubFetch({
      'PUT /api/account/seerr/notifications': (init?: RequestInit) => {
        const patch = JSON.parse(String(init?.body ?? '{}')) as Partial<SeerrUserNotificationSettings>;
        return {
          ...SEERR_DATA.notifications,
          ...patch,
          notificationTypes: {},
        };
      },
    });

    const { user } = renderWithProviders(
      <SeerrNotificationsPanel
        data={SEERR_DATA}
        csrfToken="csrf-seerr-1"
        userId={1}
        reload={vi.fn()}
        notify={notify}
        updateData={updateData}
      />,
    );

    await user.click(screen.getByRole('checkbox', { name: 'Email notifications' }));
    await user.click(screen.getByRole('checkbox', { name: 'Discord notifications' }));

    const discordIdInput = await screen.findByLabelText('Discord user ID');
    await user.type(discordIdInput, '123456789012345678');
    await user.click(screen.getByRole('checkbox', { name: 'Web push notifications' }));

    await user.click(screen.getByRole('button', { name: 'Save Seerr notifications' }));

    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith({
        kind: 'success',
        message: 'Seerr notification settings saved.',
      });
    });

    const putCall = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/account/seerr/notifications',
    );
    expect(putCall).toBeDefined();
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({
      emailEnabled: false,
      discordEnabled: true,
      discordIds: '123456789012345678',
      telegramEnabled: false,
      webPushEnabled: true,
    });
    expect((putCall?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-seerr-1');
    expect(updateData).toHaveBeenCalledWith({
      ...SEERR_DATA,
      notifications: {
        emailEnabled: false,
        discordEnabled: true,
        discordIds: '123456789012345678',
        telegramEnabled: false,
        webPushEnabled: true,
        notificationTypes: {},
      },
    });
  });

  it('TrackseerrNotificationsPanel: toggles prefs, PUTs body, adds/tests/deletes delivery channel', async () => {
    const notify = vi.fn();
    const initialPrefs: TrackseerrNotificationPrefItem[] = [
      { event: 'request_approved', inApp: true, external: false },
    ];
    const initialChannels: TrackseerrNotificationChannelItem[] = [
      { id: 'ch-1', name: 'Existing Discord', type: 'discord', enabled: true, events: ['request_approved'] },
    ];

    const { calls } = stubFetch({
      'GET /api/account/trackseerr/notifications/prefs': {
        configured: true,
        items: initialPrefs,
      },
      'GET /api/account/trackseerr/notifications/channels': {
        configured: true,
        items: initialChannels,
      },
      'PUT /api/account/trackseerr/notifications/prefs': (init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          prefs: TrackseerrNotificationPrefItem[];
        };
        return { items: body.prefs };
      },
      'POST /api/account/trackseerr/notifications/channels': (init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          name: string;
          type: string;
        };
        return {
          id: 'ch-2',
          name: body.name,
          type: body.type,
          enabled: true,
          events: [],
        } satisfies TrackseerrNotificationChannelItem;
      },
      'POST /api/account/trackseerr/notifications/channels/test': {
        ok: true,
        message: 'Test delivered.',
      },
      'DELETE /api/account/trackseerr/notifications/channels/ch-1': null,
    });

    const { user } = renderWithProviders(
      <TrackseerrNotificationsPanel
        data={TRACKSEERR_DATA}
        csrfToken="csrf-ts-1"
        userId={1}
        reload={vi.fn()}
        notify={notify}
        updateData={vi.fn()}
      />,
    );

    expect(await screen.findByText('request_approved')).toBeTruthy();

    // Toggle External on and In-App off, then Save prefs
    await user.click(screen.getByRole('checkbox', { name: 'External' }));
    await user.click(screen.getByRole('checkbox', { name: 'In-App' }));
    await user.click(screen.getByRole('button', { name: 'Save prefs' }));

    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith({
        kind: 'success',
        message: 'Music notification preferences saved.',
      });
    });

    const putPrefs = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/account/trackseerr/notifications/prefs',
    );
    expect(putPrefs).toBeDefined();
    expect(JSON.parse(String(putPrefs?.init?.body))).toEqual({
      prefs: [{ event: 'request_approved', inApp: false, external: true }],
    });

    // Add and test a channel
    await user.type(screen.getByPlaceholderText('Channel name'), 'Alerts');
    await user.selectOptions(screen.getByLabelText('Channel type'), 'webhook');
    await user.type(screen.getByPlaceholderText('https://…'), 'https://hooks.example.com/music');

    await user.click(screen.getByRole('button', { name: 'Test channel' }));
    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith({ kind: 'success', message: 'Test delivered.' });
    });

    await user.click(screen.getByRole('button', { name: 'Add channel' }));
    expect(await screen.findByText('Alerts')).toBeTruthy();

    // Delete existing channel via two-tap ConfirmButton
    await user.click(screen.getByRole('button', { name: 'Delete Existing Discord' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    await waitFor(() => {
      expect(screen.queryByText('Existing Discord')).toBeNull();
    });
    expect(
      calls.some(
        (c) =>
          c.method === 'DELETE' &&
          c.path === '/api/account/trackseerr/notifications/channels/ch-1',
      ),
    ).toBe(true);
  });

  it('NotificationBell: shows unread count, opens inbox, clicking notification opens target & marks read, Mark all read resets count', async () => {
    let localUnread = 1;
    let musicUnread = 1;

    const { calls } = stubFetch({
      'GET /api/account/notifications/unread-count': () => ({ unread: localUnread }),
      'GET /api/account/trackseerr/notifications/unread-count': () => ({
        configured: true,
        unread: musicUnread,
      }),
      'GET /api/account/notifications/inbox': {
        items: [LOCAL_ITEM, LOCAL_ITEM_READ],
        unread: localUnread,
        hasMore: false,
      },
      'GET /api/account/trackseerr/notifications/inbox': {
        configured: true,
        items: [
          {
            id: 'ts-99',
            event: 'album_available',
            title: 'Random Access Memories ready',
            message: 'Daft Punk album imported.',
            link: '#/music',
            createdAt: '2026-12-11T09:00:00Z',
            readAt: null,
          },
        ],
        total: 1,
        unread: musicUnread,
      },
      'POST /api/account/notifications/inbox/7/read': () => {
        localUnread = 0;
        return null;
      },
      'POST /api/account/notifications/inbox/read-all': () => {
        localUnread = 0;
        return null;
      },
      'POST /api/account/trackseerr/notifications/inbox/read-all': () => {
        musicUnread = 0;
        return null;
      },
    });

    const onOpenNotificationSettings = vi.fn();
    const { user } = renderWithProviders(
      <NotificationPollProvider
        csrfToken="csrf-bell-1"
        userId={1}
        availableFeatures={new Set(['music'])}
      >
        <NotificationBell
          csrfToken="csrf-bell-1"
          userId={1}
          availableFeatures={new Set(['music'])}
          onOpenNotificationSettings={onOpenNotificationSettings}
        />
      </NotificationPollProvider>,
    );

    // Polled unread count appears on the bell button
    const bellBtn = await screen.findByRole('button', { name: 'Notifications (2 unread)' });
    await user.click(bellBtn);

    const dialog = await screen.findByRole('dialog', { name: 'Notifications inbox' });
    expect(await within(dialog).findByText('Dune is ready')).toBeTruthy();
    expect(within(dialog).getByText('Random Access Memories ready')).toBeTruthy();

    // Clicking the local notification marks it read, closes inbox, and navigates to the Books library
    await user.click(within(dialog).getByRole('button', { name: /^Dune is ready/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Notifications inbox' })).toBeNull();
    });
    expect(window.location.hash).toBe('#/discover/books/library');
    expect(
      calls.some(
        (c) => c.method === 'POST' && c.path === '/api/account/notifications/inbox/7/read',
      ),
    ).toBe(true);
    expect(await screen.findByRole('button', { name: 'Notifications (1 unread)' })).toBeTruthy();

    // Reopen bell and click Mark all read -> POSTs both adapters and resets unread count to 0
    await user.click(screen.getByRole('button', { name: 'Notifications (1 unread)' }));
    const reopened = await screen.findByRole('dialog', { name: 'Notifications inbox' });
    const markAllBtn = (await within(reopened).findByRole('button', {
      name: 'Mark all read',
    })) as HTMLButtonElement;
    expect(markAllBtn.disabled).toBe(false);

    await user.click(markAllBtn);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
    });
    expect(markAllBtn.disabled).toBe(true);
    expect(
      calls.some(
        (c) => c.method === 'POST' && c.path === '/api/account/notifications/inbox/read-all',
      ),
    ).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.method === 'POST' &&
          c.path === '/api/account/trackseerr/notifications/inbox/read-all',
      ),
    ).toBe(true);

    // Clicking "Notification settings" closes dialog and calls handler
    await user.click(within(reopened).getByRole('button', { name: 'Notification settings' }));
    expect(onOpenNotificationSettings).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Notifications inbox' })).toBeNull();
  });

  it('SeerrNotificationsPanel: disables Save while in flight and reports a server error', async () => {
    const notify = vi.fn();
    const updateData = vi.fn();
    let release: (value: unknown) => void = () => undefined;
    stubFetch({
      'PUT /api/account/seerr/notifications': () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    const { user } = renderWithProviders(
      <SeerrNotificationsPanel
        data={SEERR_DATA}
        csrfToken="csrf-seerr-2"
        userId={1}
        reload={vi.fn()}
        notify={notify}
        updateData={updateData}
      />,
    );

    const save = screen.getByRole('button', { name: 'Save Seerr notifications' });
    await user.click(save);
    expect(save.hasAttribute('disabled')).toBe(true);

    release(errorResponse(502, 'Seerr is down.'));
    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith({ kind: 'error', message: 'Seerr is down.' });
    });
    expect(save.hasAttribute('disabled')).toBe(false);
    expect(updateData).not.toHaveBeenCalled();
  });

  it('TrackseerrNotificationsPanel: a failed save reports the error and leaves Save usable', async () => {
    const notify = vi.fn();
    stubFetch({
      'GET /api/account/trackseerr/notifications/prefs': {
        configured: true,
        items: [{ event: 'request_approved', inApp: true, external: false }],
      },
      'GET /api/account/trackseerr/notifications/channels': { configured: true, items: [] },
      'PUT /api/account/trackseerr/notifications/prefs': () => errorResponse(502, 'TrackSeerr is down.'),
    });
    const { user } = renderWithProviders(
      <TrackseerrNotificationsPanel
        data={TRACKSEERR_DATA}
        csrfToken="csrf-ts-2"
        userId={1}
        reload={vi.fn()}
        notify={notify}
        updateData={vi.fn()}
      />,
    );

    const save = await screen.findByRole('button', { name: 'Save prefs' });
    await user.click(save);
    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith({ kind: 'error', message: 'TrackSeerr is down.' });
    });
    expect(save.hasAttribute('disabled')).toBe(false);
  });

  it('NotificationBell: an empty inbox renders and Escape or an outside click closes it', async () => {
    stubFetch({
      'GET /api/account/notifications/unread-count': { unread: 0 },
      'GET /api/account/notifications/inbox': { items: [], unread: 0, hasMore: false },
    });
    const { user } = renderWithProviders(
      <div>
        <p>Outside</p>
        <NotificationBell
          csrfToken="csrf-bell-2"
          userId={1}
          availableFeatures={new Set()}
          onOpenNotificationSettings={vi.fn()}
        />
      </div>,
    );

    const bell = screen.getByRole('button', { name: 'Notifications' });
    await user.click(bell);
    expect(await screen.findByText('No notifications yet.')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Notifications inbox' })).toBeNull();

    await user.click(bell);
    await user.click(screen.getByText('Outside'));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Notifications inbox' })).toBeNull();
    });
  });
});
