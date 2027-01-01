// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_PRESETS,
  type AdminFeatureItem,
  type AdminGeneralSettings,
  type ConnectionItem,
  type HealthResponse,
} from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { AdminThemeSection } from '../../../views/AdminThemeSection';
import { BrandingSection } from '../../../../settings/BrandingSection';
import { SiteIdentitySection } from '../../../../settings/SiteIdentitySection';
import { FeaturesSection } from '../../../../settings/FeaturesSection';
import { ConnectionsSection } from '../../../../settings/ConnectionsSection';
import { ConnectionSetupPanel } from '../../../../settings/ConnectionSetupPanel';

function csrfHeader(init: RequestInit | undefined): string | undefined {
  return (init?.headers as Record<string, string> | undefined)?.['X-CSRF-Token'];
}

const HEALTH_BASE: HealthResponse = {
  status: 'ok',
  service: 'homelobby',
  appName: 'Home Lobby',
  appLogoUrl: null,
  loginArtUrl: null,
  logoScale: 1,
  landingPage: null,
  version: '1.0.0',
  timestamp: '2026-12-01T00:00:00.000Z',
  readOnly: false,
};

const GENERAL_BASE: AdminGeneralSettings = {
  appName: { value: 'Our Place', fallback: 'Home Lobby', overridden: true },
  landingPage: 'services',
  requireAdminMfa: false,
  trustProviderMfa: true,
};

const FEATURES_LIST: readonly AdminFeatureItem[] = [
  {
    id: 'movies_tv',
    label: 'Movies & TV',
    description: 'Browse and request movies and shows.',
    configured: true,
    enabled: true,
  },
  {
    id: 'books',
    label: 'Books',
    description: 'Browse and request books.',
    configured: false,
    enabled: false,
  },
];

const CONNECTIONS_LIST: readonly ConnectionItem[] = [
  {
    slug: 'seerr',
    name: 'Seerr',
    description: 'Movies and TV requests',
    icon: 'tv',
    state: 'incomplete',
    env: [
      { name: 'SEERR_URL', required: true, set: true, kind: 'url' },
      { name: 'SEERR_API_KEY', required: true, set: true, kind: 'secret' },
    ],
    features: ['movies_tv'],
    checkedAt: null,
    testable: true,
  },
  {
    slug: 'plex',
    name: 'Plex',
    description: 'Media server',
    icon: 'server',
    state: 'not_configured',
    env: [{ name: 'PLEX_TOKEN', required: true, set: false, kind: 'secret' }],
    features: [],
    checkedAt: null,
    testable: false,
  },
];

describe('AdminThemeSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('applies preset, cancels dirty edits, saves overrides via PUT, and two-tap resets via DELETE', async () => {
    const preset = THEME_PRESETS[1]!;
    const { calls } = stubFetch({
      'GET /api/theme': { colors: {}, updatedAt: null },
      'PUT /api/admin/theme': {
        colors: { accent: preset.colors.accent },
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
      'DELETE /api/admin/theme': { colors: {}, updatedAt: null },
    });

    const { user } = renderWithProviders(<AdminThemeSection csrfToken="csrf-theme-1" />);

    const presetBtn = await screen.findByRole('button', { name: preset.label });
    await user.click(presetBtn);

    const cancelBtn = screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement;
    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(cancelBtn.disabled).toBe(false);
    expect(saveBtn.disabled).toBe(false);

    // Cancel reverts dirty draft
    await user.click(cancelBtn);
    expect(saveBtn.disabled).toBe(true);

    // Re-apply preset and Save
    await user.click(presetBtn);
    await user.click(saveBtn);

    await waitFor(() => {
      expect(saveBtn.disabled).toBe(true);
    });

    const putCall = calls.find((c) => c.method === 'PUT' && c.path === '/api/admin/theme');
    expect(putCall).toBeDefined();
    expect(csrfHeader(putCall?.init)).toBe('csrf-theme-1');

    // Two-tap ConfirmButton reset
    const resetBtn = screen.getByRole('button', { name: 'Reset to Obsidian & Amber' });
    await waitFor(() => expect((resetBtn as HTMLButtonElement).disabled).toBe(false));
    await user.click(resetBtn);
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(screen.getByRole('button', { name: 'Are you sure?' })).toBe(resetBtn);

    // Tap elsewhere disarms
    await user.click(screen.getByText('Theme'));
    expect(screen.getByRole('button', { name: 'Reset to Obsidian & Amber' })).toBe(resetBtn);

    // Second tap executes DELETE
    await user.click(resetBtn);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/admin/theme')).toBe(true);
    });
    const deleteCall = calls.find((c) => c.method === 'DELETE' && c.path === '/api/admin/theme');
    expect(csrfHeader(deleteCall?.init)).toBe('csrf-theme-1');
  });

  it('shows load error when GET /api/theme fails', async () => {
    stubFetch({
      'GET /api/theme': errorResponse(500, 'Theme load failed'),
    });

    renderWithProviders(<AdminThemeSection csrfToken="csrf-theme-err" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Theme load failed');
  });
});

describe('BrandingSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uploads logo, scales logo slider, and removes logo via two-tap ConfirmButton', async () => {
    const onAppInfoChanged = vi.fn();
    const { calls } = stubFetch({
      'GET /api/health': HEALTH_BASE,
      'POST /api/admin/branding/logo': {
        logoUrl: '/api/branding/asset/logo.png',
        loginArtUrl: null,
        logoScale: 1,
      },
      'PUT /api/admin/branding/logo-scale': {
        logoUrl: '/api/branding/asset/logo.png',
        loginArtUrl: null,
        logoScale: 1.5,
      },
      'DELETE /api/admin/branding/logo': {
        logoUrl: null,
        loginArtUrl: null,
        logoScale: 1.5,
      },
    });

    const { user } = renderWithProviders(
      <BrandingSection csrfToken="csrf-brand-1" onAppInfoChanged={onAppInfoChanged} />,
    );

    const fileInput = (await screen.findByLabelText('Logo image file')) as HTMLInputElement;
    const logoCard = fileInput.closest('section') as HTMLElement;
    const uploadBtn = within(logoCard).getByRole('button', { name: 'Upload' }) as HTMLButtonElement;
    const removeBtn = within(logoCard).getByRole('button', { name: 'Remove' }) as HTMLButtonElement;

    expect(uploadBtn.disabled).toBe(true);
    expect(removeBtn.disabled).toBe(true);

    // Select a file and upload
    const file = new File(['png-bytes'], 'logo.png', { type: 'image/png' });
    await user.upload(fileInput, file);
    expect(uploadBtn.disabled).toBe(false);

    await user.click(uploadBtn);
    expect(await screen.findByText('Logo uploaded')).toBeTruthy();
    expect(onAppInfoChanged).toHaveBeenCalled();

    const postCall = calls.find(
      (c) => c.method === 'POST' && c.path === '/api/admin/branding/logo',
    );
    expect(postCall).toBeDefined();
    expect(csrfHeader(postCall?.init)).toBe('csrf-brand-1');
    expect(postCall?.init?.body).toBeInstanceOf(FormData);

    // Change logo scale slider
    const slider = screen.getByLabelText('Logo scale') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '1.5' } });
    expect(screen.getByText('1.50×')).toBeTruthy();

    await waitFor(() => {
      const scaleCall = calls.find(
        (c) => c.method === 'PUT' && c.path === '/api/admin/branding/logo-scale',
      );
      expect(scaleCall).toBeDefined();
      expect(csrfHeader(scaleCall?.init)).toBe('csrf-brand-1');
      expect(JSON.parse(String(scaleCall?.init?.body))).toEqual({ scale: 1.5 });
    });

    // Remove logo via two-tap ConfirmButton
    const currentRemoveBtn = within(logoCard).getByRole('button', { name: 'Remove' });
    await user.click(currentRemoveBtn);
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(within(logoCard).getByRole('button', { name: 'Are you sure?' }));

    expect(await screen.findByText('Logo removed')).toBeTruthy();
    const deleteCall = calls.find(
      (c) => c.method === 'DELETE' && c.path === '/api/admin/branding/logo',
    );
    expect(deleteCall).toBeDefined();
    expect(csrfHeader(deleteCall?.init)).toBe('csrf-brand-1');
  });

  it('retries on load failure and surfaces upload error toast', async () => {
    let attempt = 0;
    stubFetch({
      'GET /api/health': () => {
        attempt += 1;
        if (attempt === 1) return errorResponse(500, 'Health check failed');
        return HEALTH_BASE;
      },
      'POST /api/admin/branding/logo': errorResponse(413, 'File too large'),
    });

    const { user } = renderWithProviders(
      <BrandingSection csrfToken="csrf-brand-2" onAppInfoChanged={vi.fn()} />,
    );

    expect((await screen.findByRole('alert')).textContent).toContain('Health check failed');
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    const fileInput = (await screen.findByLabelText('Logo image file')) as HTMLInputElement;
    const logoCard = fileInput.closest('section') as HTMLElement;
    await user.upload(fileInput, new File(['x'], 'big.png', { type: 'image/png' }));
    await user.click(within(logoCard).getByRole('button', { name: 'Upload' }));

    expect(await screen.findByText('File too large')).toBeTruthy();
  });
});

describe('SiteIdentitySection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('validates app name, resets to server default, and saves updated settings with CSRF', async () => {
    const onAppInfoChanged = vi.fn();
    const { calls } = stubFetch({
      'GET /api/admin/general': GENERAL_BASE,
      'PUT /api/admin/general': {
        ...GENERAL_BASE,
        appName: { value: 'Home Lobby', fallback: 'Home Lobby', overridden: false },
        landingPage: null,
      },
    });

    const { user } = renderWithProviders(
      <SiteIdentitySection
        csrfToken="csrf-site-1"
        availableFeatures={new Set(['movies_tv'])}
        onAppInfoChanged={onAppInfoChanged}
      />,
    );

    const nameInput = (await screen.findByLabelText('App name')) as HTMLInputElement;
    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(nameInput.value).toBe('Our Place');
    expect(saveBtn.disabled).toBe(true);

    // Blank name shows inline message and disables Save
    await user.clear(nameInput);
    expect(screen.getByText('Enter a name.')).toBeTruthy();
    expect(saveBtn.disabled).toBe(true);

    // Reset to server default + change opening page
    await user.click(screen.getByRole('button', { name: 'Use server default (Home Lobby)' }));
    expect(nameInput.value).toBe('Home Lobby');
    await user.selectOptions(screen.getByLabelText('Opening page'), '');

    expect(saveBtn.disabled).toBe(false);
    await user.click(saveBtn);

    expect(await screen.findByText('Site identity saved')).toBeTruthy();
    expect(onAppInfoChanged).toHaveBeenCalledTimes(1);

    const putCall = calls.find((c) => c.method === 'PUT' && c.path === '/api/admin/general');
    expect(putCall).toBeDefined();
    expect(csrfHeader(putCall?.init)).toBe('csrf-site-1');
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({
      appName: { source: 'env' },
      landingPage: null,
    });
  });

  it('retries when general settings fail to load', async () => {
    let attempt = 0;
    stubFetch({
      'GET /api/admin/general': () => {
        attempt += 1;
        if (attempt === 1) return errorResponse(500, 'Identity load failed');
        return GENERAL_BASE;
      },
    });

    const { user } = renderWithProviders(
      <SiteIdentitySection
        csrfToken="csrf-site-2"
        availableFeatures={new Set()}
        onAppInfoChanged={vi.fn()}
      />,
    );

    expect((await screen.findByRole('alert')).textContent).toContain('Identity load failed');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('App name')).toBeTruthy();
  });
});

describe('FeaturesSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('toggles configured feature switch via PUT with CSRF and routes unconfigured shortcut', async () => {
    const onFeaturesChanged = vi.fn();
    const openSection = vi.fn();
    const { calls } = stubFetch({
      'GET /api/admin/features': { features: FEATURES_LIST },
      'PUT /api/admin/features/movies_tv': {
        features: FEATURES_LIST.map((f) =>
          f.id === 'movies_tv' ? { ...f, enabled: false } : f,
        ),
      },
    });

    const { user } = renderWithProviders(
      <FeaturesSection
        csrfToken="csrf-feat-1"
        onFeaturesChanged={onFeaturesChanged}
        openSection={openSection}
      />,
    );

    const moviesSwitch = (await screen.findByRole('switch', {
      name: 'Movies & TV',
    })) as HTMLButtonElement;
    const booksSwitch = screen.getByRole('switch', { name: 'Books' }) as HTMLButtonElement;
    expect(booksSwitch.disabled).toBe(true);

    await user.click(moviesSwitch);
    await waitFor(() => {
      expect(moviesSwitch.getAttribute('aria-checked')).toBe('false');
    });
    await waitFor(() => expect(onFeaturesChanged).toHaveBeenCalledTimes(1));

    const putCall = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/admin/features/movies_tv',
    );
    expect(putCall).toBeDefined();
    expect(csrfHeader(putCall?.init)).toBe('csrf-feat-1');
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({ enabled: false });

    await user.click(screen.getByRole('button', { name: 'See connections' }));
    expect(openSection).toHaveBeenCalledWith('connections');
  });

  it('retries on load error and reverts switch on PUT error', async () => {
    let attempt = 0;
    stubFetch({
      'GET /api/admin/features': () => {
        attempt += 1;
        if (attempt === 1) return errorResponse(500, 'Features unavailable');
        return { features: FEATURES_LIST };
      },
      'PUT /api/admin/features/movies_tv': errorResponse(500, 'Feature save error'),
    });

    const { user } = renderWithProviders(
      <FeaturesSection
        csrfToken="csrf-feat-2"
        onFeaturesChanged={vi.fn()}
        openSection={vi.fn()}
      />,
    );

    expect((await screen.findByRole('alert')).textContent).toContain('Features unavailable');
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    const moviesSwitch = await screen.findByRole('switch', { name: 'Movies & TV' });
    await user.click(moviesSwitch);
    expect(await screen.findByText(/Feature save error/)).toBeTruthy();
    expect(moviesSwitch.getAttribute('aria-checked')).toBe('true');
  });
});

describe('ConnectionsSection and ConnectionSetupPanel interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('never prefills secrets, tests connection with CSRF, discards secret on close, and copies snippet', async () => {
    const { calls } = stubFetch({
      'GET /api/admin/connections': { connections: CONNECTIONS_LIST },
      'POST /api/admin/connections/seerr/test': {
        result: 'ok',
        message: 'Connected to Seerr 2.0',
      },
    });

    const { user } = renderWithProviders(<ConnectionsSection csrfToken="csrf-conn-1" />);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const openSetupBtn = await screen.findByRole('button', {
      name: 'Open check values for Seerr',
    });
    await user.click(openSetupBtn);

    const setupGroup = screen.getByRole('group', { name: 'Seerr setup' });
    const urlInput = within(setupGroup).getByLabelText(/^SEERR_URL/) as HTMLInputElement;
    const secretInput = within(setupGroup).getByLabelText(/^SEERR_API_KEY/) as HTMLInputElement;

    // Secret field is never prefilled from the server even when set: true
    expect(urlInput.value).toBe('');
    expect(secretInput.value).toBe('');
    expect(secretInput.type).toBe('password');

    const testBtn = within(setupGroup).getByRole('button', { name: 'Test' }) as HTMLButtonElement;
    expect(testBtn.disabled).toBe(true);

    await user.type(urlInput, 'http://192.168.1.50:5055');
    await user.type(secretInput, 'my-secret-api-key');
    expect(testBtn.disabled).toBe(false);

    // Snippet masks the secret by default
    const snippet = within(setupGroup).getByLabelText('Seerr environment snippet');
    expect(snippet.textContent).toContain('SEERR_URL=http://192.168.1.50:5055');
    expect(snippet.textContent).not.toContain('my-secret-api-key');
    expect(snippet.textContent).toContain('••••••••');

    // Reveal button unmasks secret input and snippet; Copy copies real values
    await user.click(within(setupGroup).getByRole('button', { name: 'Show SEERR_API_KEY' }));
    expect(secretInput.type).toBe('text');
    expect(snippet.textContent).toContain('SEERR_API_KEY=my-secret-api-key');

    await user.click(within(setupGroup).getByRole('button', { name: 'docker compose' }));
    expect(snippet.textContent).toContain('environment:');

    await user.click(within(setupGroup).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith(
      "environment:\n  SEERR_URL: 'http://192.168.1.50:5055'\n  SEERR_API_KEY: 'my-secret-api-key'",
    );
    expect(await within(setupGroup).findByText('Copied')).toBeTruthy();

    // Test connection posts with CSRF header and displays status chip + message
    await user.click(testBtn);
    expect(await within(setupGroup).findByText('Works')).toBeTruthy();
    expect(within(setupGroup).getByText('Connected to Seerr 2.0')).toBeTruthy();

    const testCall = calls.find(
      (c) => c.method === 'POST' && c.path === '/api/admin/connections/seerr/test',
    );
    expect(testCall).toBeDefined();
    expect(csrfHeader(testCall?.init)).toBe('csrf-conn-1');
    expect(JSON.parse(String(testCall?.init?.body))).toEqual({
      values: {
        SEERR_URL: 'http://192.168.1.50:5055',
        SEERR_API_KEY: 'my-secret-api-key',
      },
    });

    // Closing and reopening discards typed values and secrets
    await user.click(screen.getByRole('button', { name: 'Close check values for Seerr' }));
    await user.click(screen.getByRole('button', { name: 'Open check values for Seerr' }));
    const reopenedGroup = screen.getByRole('group', { name: 'Seerr setup' });
    expect((within(reopenedGroup).getByLabelText(/^SEERR_API_KEY/) as HTMLInputElement).value).toBe('');
    expect(reopenedGroup.textContent).not.toContain('my-secret-api-key');
  });

  it('shows rate-limit alert on 429 in standalone ConnectionSetupPanel and retries load error in ConnectionsSection', async () => {
    let attempt = 0;
    stubFetch({
      'GET /api/admin/connections': () => {
        attempt += 1;
        if (attempt === 1) return errorResponse(500, 'Connections probe failed');
        return { connections: CONNECTIONS_LIST };
      },
      'POST /api/admin/connections/seerr/test': errorResponse(429, 'Rate limited'),
    });

    const { user } = renderWithProviders(
      <div>
        <ConnectionsSection csrfToken="csrf-conn-2" />
        <ConnectionSetupPanel item={CONNECTIONS_LIST[0]!} csrfToken="csrf-conn-2" />
      </div>,
    );

    expect((await screen.findByRole('alert')).textContent).toContain('Connections probe failed');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Not set up' })).toBeTruthy();

    const setup = screen.getByRole('group', { name: 'Seerr setup' });
    await user.type(within(setup).getByLabelText(/^SEERR_URL/), 'http://192.168.1.10:5055');
    await user.type(within(setup).getByLabelText(/^SEERR_API_KEY/), 'tok');
    await user.click(within(setup).getByRole('button', { name: 'Test' }));

    expect(await within(setup).findByRole('alert')).toBeTruthy();
    expect(within(setup).getByRole('alert').textContent).toContain(
      'Too many tests. Wait a minute and try again.',
    );
  });
});
