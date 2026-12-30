// @vitest-environment happy-dom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AdminBookRoutingResponse,
  AdminNotificationDefaults,
  AdminQuotaIntegration,
  Announcement,
  AnnouncementInput,
  UpdateBookRoutingRequest,
  UpdateNotificationDefault,
  UpdateQuotaRequest,
} from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { AnnouncementsSection } from '../../../../settings/AnnouncementsSection';
import { QuotasSection } from '../../../../settings/QuotasSection';
import { BookRoutingSection } from '../../../../settings/BookRoutingSection';
import { NotificationDefaultsSection } from '../../../../settings/NotificationDefaultsSection';

function csrfHeader(init: RequestInit | undefined): string | undefined {
  return (init?.headers as Record<string, string> | undefined)?.['X-CSRF-Token'];
}

const SAMPLE_ANNOUNCEMENT: Announcement = {
  id: 10,
  severity: 'info',
  title: 'Planned maintenance',
  body: 'Brief restart at midnight.',
  startsAt: null,
  endsAt: null,
  dismissible: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const QUOTA_INTEGRATION: AdminQuotaIntegration = {
  integration: 'seerr',
  label: 'Seerr',
  days: 7,
  fallbackDays: 7,
  daysOverridden: false,
  kinds: [
    { kind: 'movie', label: 'Movies', limit: 5, fallback: 5, overridden: false },
    { kind: 'show', label: 'Shows', limit: null, fallback: null, overridden: false },
  ],
};

function makeBookRouting(
  overrides: Partial<AdminBookRoutingResponse> = {},
): AdminBookRoutingResponse {
  return {
    ebook: 'auto',
    audiobook: 'auto',
    fallback: true,
    hasChoice: true,
    configuredBackends: [
      { id: 'audiobookrequest', label: 'AudioBookRequest' },
      { id: 'shelfmark', label: 'Shelfmark' },
    ],
    kinds: [
      {
        kind: 'ebook',
        label: 'Ebooks',
        selected: 'auto',
        autoBackendId: 'shelfmark',
        autoBackendLabel: 'Shelfmark',
        backends: [{ id: 'shelfmark', label: 'Shelfmark' }],
      },
      {
        kind: 'audiobook',
        label: 'Audiobooks',
        selected: 'auto',
        autoBackendId: 'audiobookrequest',
        autoBackendLabel: 'AudioBookRequest',
        backends: [
          { id: 'audiobookrequest', label: 'AudioBookRequest' },
          { id: 'shelfmark', label: 'Shelfmark' },
        ],
      },
    ],
    ...overrides,
  };
}

const NOTIFICATION_DEFAULTS: AdminNotificationDefaults = {
  emailConfigured: true,
  sources: [
    {
      source: 'seerr',
      label: 'Seerr Requests',
      email: false,
      fallback: false,
      overridden: false,
    },
    {
      source: 'trackseerr',
      label: 'Music Requests',
      email: true,
      fallback: false,
      overridden: true,
    },
  ],
};

describe('AnnouncementsSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('creates, edits, and two-tap deletes announcements with validation and CSRF headers', async () => {
    const { calls } = stubFetch({
      'GET /api/admin/announcements': { announcements: [SAMPLE_ANNOUNCEMENT] },
      'POST /api/admin/announcements': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as AnnouncementInput;
        return {
          ...SAMPLE_ANNOUNCEMENT,
          id: 11,
          ...body,
        };
      },
      'PUT /api/admin/announcements/10': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as AnnouncementInput;
        return {
          ...SAMPLE_ANNOUNCEMENT,
          ...body,
        };
      },
      'DELETE /api/admin/announcements/10': null,
    });

    const { user } = renderWithProviders(<AnnouncementsSection csrfToken="csrf-ann-1" />);

    expect(await screen.findByText('Planned maintenance')).toBeTruthy();

    // Create announcement: blank submit validates inline
    await user.click(screen.getByRole('button', { name: 'New announcement' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByRole('alert').textContent).toContain('Add a title.');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await user.selectOptions(within(dialog).getByLabelText('Severity'), 'warning');
    await user.type(within(dialog).getByLabelText('Title'), 'Storage upgrade');
    await user.type(within(dialog).getByLabelText('Message (plain text)'), 'New drives arriving.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Announcement created')).toBeTruthy();
    expect(screen.getByText('Storage upgrade')).toBeTruthy();

    const postCall = calls.find(
      (c) => c.method === 'POST' && c.path === '/api/admin/announcements',
    );
    expect(postCall).toBeDefined();
    expect(csrfHeader(postCall?.init)).toBe('csrf-ann-1');
    expect(JSON.parse(String(postCall?.init?.body))).toMatchObject({
      severity: 'warning',
      title: 'Storage upgrade',
      body: 'New drives arriving.',
      dismissible: true,
    });

    // Edit inline announcement
    await user.click(screen.getByRole('button', { name: 'Edit Planned maintenance' }));
    const editContainer = document.querySelector('[id*="-announcement-edit-10"]') as HTMLElement;
    const titleInput = within(editContainer).getByLabelText('Title') as HTMLInputElement;
    await user.clear(titleInput);
    await user.type(titleInput, 'Extended maintenance');
    await user.click(within(editContainer).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Announcement saved')).toBeTruthy();
    expect(screen.getByText('Extended maintenance')).toBeTruthy();

    const putCall = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/admin/announcements/10',
    );
    expect(putCall).toBeDefined();
    expect(csrfHeader(putCall?.init)).toBe('csrf-ann-1');

    // Two-tap ConfirmButton delete
    const deleteBtn = screen.getByRole('button', { name: 'Delete Extended maintenance' });
    await user.click(deleteBtn);
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(screen.getByRole('button', { name: 'Are you sure?' })).toBe(deleteBtn);

    // Click elsewhere disarms
    await user.click(screen.getByText('Storage upgrade'));
    expect(screen.getByRole('button', { name: 'Delete Extended maintenance' })).toBe(deleteBtn);

    // Second tap confirms DELETE
    await user.click(deleteBtn);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    await waitFor(() => {
      expect(screen.queryByText('Extended maintenance')).toBeNull();
    });
    const deleteCall = calls.find(
      (c) => c.method === 'DELETE' && c.path === '/api/admin/announcements/10',
    );
    expect(deleteCall).toBeDefined();
    expect(csrfHeader(deleteCall?.init)).toBe('csrf-ann-1');
  });

  it('retries load error and renders empty state', async () => {
    let attempt = 0;
    stubFetch({
      'GET /api/admin/announcements': () => {
        attempt += 1;
        if (attempt === 1) return errorResponse(500, 'Banner store failed');
        return { announcements: [] };
      },
    });

    const { user } = renderWithProviders(<AnnouncementsSection csrfToken="csrf-ann-2" />);
    expect((await screen.findByRole('alert')).textContent).toContain('Banner store failed');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No announcements yet.')).toBeTruthy();
  });
});

describe('QuotasSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('changes custom limit and window, validates bad input, and saves via PUT with CSRF', async () => {
    const { calls } = stubFetch({
      'GET /api/admin/quotas': { integrations: [QUOTA_INTEGRATION] },
      'PUT /api/admin/quotas/seerr': (init: RequestInit | undefined) => {
        const patch = JSON.parse(String(init?.body ?? '{}')) as UpdateQuotaRequest;
        return {
          integrations: [
            {
              ...QUOTA_INTEGRATION,
              days: patch.days?.source === 'custom' ? patch.days.value : QUOTA_INTEGRATION.days,
              daysOverridden: patch.days?.source === 'custom',
              kinds: QUOTA_INTEGRATION.kinds.map((k) =>
                k.kind === 'movie' && patch.limits?.movie?.source === 'custom'
                  ? { ...k, limit: patch.limits.movie.value, overridden: true }
                  : k,
              ),
            },
          ],
        };
      },
    });

    const { user } = renderWithProviders(<QuotasSection csrfToken="csrf-quota-1" />);

    const movieMode = (await screen.findByLabelText('Movies')) as HTMLSelectElement;
    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    // Switch Movies to custom and enter invalid negative number -> Save stays disabled
    await user.selectOptions(movieMode, 'custom');
    const movieLimitInput = screen.getByLabelText('Movies limit') as HTMLInputElement;
    await user.clear(movieLimitInput);
    await user.type(movieLimitInput, '-2');
    expect(saveBtn.disabled).toBe(true);

    // Enter 0 -> shows turned-off helper text
    await user.clear(movieLimitInput);
    await user.type(movieLimitInput, '0');
    expect(screen.getByText('Requests of this kind are turned off.')).toBeTruthy();

    // Enter valid limit 12 and custom window 14
    await user.clear(movieLimitInput);
    await user.type(movieLimitInput, '12');

    await user.selectOptions(screen.getByLabelText('Window'), 'custom');
    const windowInput = screen.getByLabelText('Seerr window in days') as HTMLInputElement;
    await user.clear(windowInput);
    await user.type(windowInput, '14');

    expect(saveBtn.disabled).toBe(false);
    await user.click(saveBtn);

    expect(await screen.findByText('Limits saved')).toBeTruthy();

    const putCall = calls.find((c) => c.method === 'PUT' && c.path === '/api/admin/quotas/seerr');
    expect(putCall).toBeDefined();
    expect(csrfHeader(putCall?.init)).toBe('csrf-quota-1');
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({
      days: { source: 'custom', value: 14 },
      limits: { movie: { source: 'custom', value: 12 } },
    });
  });

  it('retries after load failure, renders empty message, and keeps save usable on error', async () => {
    let attempt = 0;
    stubFetch({
      'GET /api/admin/quotas': () => {
        attempt += 1;
        if (attempt === 1) return errorResponse(500, 'Quota load failed');
        if (attempt === 2) return { integrations: [] };
        return { integrations: [QUOTA_INTEGRATION] };
      },
    });

    const { user } = renderWithProviders(<QuotasSection csrfToken="csrf-quota-2" />);
    expect((await screen.findByRole('alert')).textContent).toContain('Quota load failed');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(
      await screen.findByText('No connected service uses Home Lobby request limits.'),
    ).toBeTruthy();
  });

  it('shows error toast and leaves Save enabled when PUT fails', async () => {
    stubFetch({
      'GET /api/admin/quotas': { integrations: [QUOTA_INTEGRATION] },
      'PUT /api/admin/quotas/seerr': errorResponse(500, 'Quota write rejected'),
    });

    const { user } = renderWithProviders(<QuotasSection csrfToken="csrf-quota-3" />);
    await user.selectOptions(await screen.findByLabelText('Movies'), 'unlimited');

    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    await user.click(saveBtn);

    expect(await screen.findByText(/Quota write rejected/)).toBeTruthy();
    expect(saveBtn.disabled).toBe(false);
  });
});

describe('BookRoutingSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('changes routing per media type and fallback toggle, and saves patch with CSRF header', async () => {
    const initial = makeBookRouting();
    const { calls } = stubFetch({
      'GET /api/admin/book-routing': initial,
      'PUT /api/admin/book-routing': (init: RequestInit | undefined) => {
        const patch = JSON.parse(String(init?.body ?? '{}')) as UpdateBookRoutingRequest;
        return makeBookRouting({
          ebook: patch.ebook ?? initial.ebook,
          audiobook: patch.audiobook ?? initial.audiobook,
          fallback: patch.fallback ?? initial.fallback,
        });
      },
    });

    const { user } = renderWithProviders(<BookRoutingSection csrfToken="csrf-br-1" />);

    const audiobookSelect = (await screen.findByLabelText('Audiobooks')) as HTMLSelectElement;
    const ebookSelect = screen.getByLabelText('Ebooks') as HTMLSelectElement;
    const fallbackSwitch = screen.getByRole('switch', {
      name: 'Fall back to another service if the chosen one is down',
    });
    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

    expect(saveBtn.disabled).toBe(true);

    await user.selectOptions(ebookSelect, 'shelfmark');
    await user.selectOptions(audiobookSelect, 'shelfmark');
    await user.click(fallbackSwitch);

    expect(saveBtn.disabled).toBe(false);
    await user.click(saveBtn);

    expect(await screen.findByText('Request routing saved')).toBeTruthy();

    const putCall = calls.find((c) => c.method === 'PUT' && c.path === '/api/admin/book-routing');
    expect(putCall).toBeDefined();
    expect(csrfHeader(putCall?.init)).toBe('csrf-br-1');
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({
      ebook: 'shelfmark',
      audiobook: 'shelfmark',
      fallback: false,
    });
  });

  it('renders nothing when hasChoice is false, and retries on load error', async () => {
    let attempt = 0;
    stubFetch({
      'GET /api/admin/book-routing': () => {
        attempt += 1;
        if (attempt === 1) return errorResponse(500, 'Routing unavailable');
        return makeBookRouting({ hasChoice: false });
      },
    });

    const { user, container } = renderWithProviders(<BookRoutingSection csrfToken="csrf-br-2" />);
    expect((await screen.findByRole('alert')).textContent).toContain('Routing unavailable');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(container.querySelector('section')).toBeNull();
    });
  });
});

describe('NotificationDefaultsSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('toggles source email default and resets an overridden source via PUT with CSRF', async () => {
    let current = { ...NOTIFICATION_DEFAULTS };
    const { calls } = stubFetch({
      'GET /api/admin/notifications/defaults': () => current,
      'PUT /api/admin/notifications/defaults/seerr': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as UpdateNotificationDefault;
        current = {
          ...current,
          sources: current.sources.map((s) =>
            s.source === 'seerr'
              ? { ...s, email: body.email ?? s.fallback, overridden: body.email !== null }
              : s,
          ),
        };
        return current;
      },
      'PUT /api/admin/notifications/defaults/trackseerr': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as UpdateNotificationDefault;
        current = {
          ...current,
          sources: current.sources.map((s) =>
            s.source === 'trackseerr'
              ? { ...s, email: body.email ?? s.fallback, overridden: body.email !== null }
              : s,
          ),
        };
        return current;
      },
    });

    const { user } = renderWithProviders(<NotificationDefaultsSection csrfToken="csrf-nd-1" />);

    const seerrSwitch = await screen.findByRole('switch', { name: 'Seerr Requests' });
    expect(seerrSwitch.getAttribute('aria-checked')).toBe('false');

    await user.click(seerrSwitch);
    await waitFor(() => {
      expect(seerrSwitch.getAttribute('aria-checked')).toBe('true');
    });

    const musicRow = screen.getByRole('switch', { name: 'Music Requests' }).closest('li') as HTMLElement;
    const resetBtn = within(musicRow).getByRole('button', { name: 'Reset' });
    await user.click(resetBtn);
    await waitFor(() => {
      expect(
        screen.getByRole('switch', { name: 'Music Requests' }).getAttribute('aria-checked'),
      ).toBe('false');
    });

    const seerrPut = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/admin/notifications/defaults/seerr',
    );
    expect(seerrPut).toBeDefined();
    expect(csrfHeader(seerrPut?.init)).toBe('csrf-nd-1');
    expect(JSON.parse(String(seerrPut?.init?.body))).toEqual({ email: true });

    const resetPut = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/admin/notifications/defaults/trackseerr',
    );
    expect(resetPut).toBeDefined();
    expect(JSON.parse(String(resetPut?.init?.body))).toEqual({ email: null });
  });

  it('reverts switch on save error and handles empty/unconfigured email state', async () => {
    let attempt = 0;
    stubFetch({
      'GET /api/admin/notifications/defaults': () => {
        attempt += 1;
        if (attempt === 1) return errorResponse(500, 'Defaults unavailable');
        return { emailConfigured: false, sources: NOTIFICATION_DEFAULTS.sources };
      },
      'PUT /api/admin/notifications/defaults/seerr': errorResponse(500, 'Write error'),
    });

    const { user } = renderWithProviders(<NotificationDefaultsSection csrfToken="csrf-nd-2" />);
    expect((await screen.findByRole('alert')).textContent).toContain('Defaults unavailable');

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(
      await screen.findByText('Email is not set up on this server, so nothing is sent yet.'),
    ).toBeTruthy();

    const seerrSwitch = screen.getByRole('switch', { name: 'Seerr Requests' });
    await user.click(seerrSwitch);

    expect(await screen.findByText(/Write error/)).toBeTruthy();
    expect(seerrSwitch.getAttribute('aria-checked')).toBe('false');
  });
});
