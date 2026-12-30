// @vitest-environment happy-dom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AdminFeatureItem,
  AdminGeneralSettings,
  AdminOidcConfig,
  BulkFeatureAccessRequest,
  FeatureAccessUser,
  SetFeatureAccessRequest,
  UpdateGeneralSettings,
  UpdateOidcConfig,
} from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { SignInSection } from '../../../../settings/SignInSection';
import { SignInSecuritySection } from '../../../../settings/SignInSecuritySection';
import { FeatureAccessSection } from '../../../../settings/FeatureAccessSection';

const BASE_OIDC: AdminOidcConfig = {
  enabled: true,
  label: 'Authentik',
  issuer: 'https://auth.example.com/application/o/hl/',
  clientId: 'hl-client',
  secretSet: true,
  groupsClaim: 'groups',
  allowedGroups: ['family'],
  adminGroups: [],
  autoRegister: true,
  matchByVerifiedEmail: true,
  trustProviderEmails: false,
  mfaAcrValues: [],
  redirectUri: 'https://hl.example.com/api/auth/oidc/callback',
  envLocked: [],
  configured: true,
};

const BASE_GENERAL: AdminGeneralSettings = {
  appName: { value: 'Home Lobby', fallback: 'Home Lobby', overridden: false },
  landingPage: null,
  requireAdminMfa: false,
  trustProviderMfa: true,
};

const FEATURES: readonly AdminFeatureItem[] = [
  {
    id: 'movies_tv',
    label: 'Movies & TV',
    description: 'Browse and request movies and shows.',
    configured: true,
    enabled: true,
  },
  {
    id: 'music',
    label: 'Music',
    description: 'Browse and request music.',
    configured: true,
    enabled: true,
  },
  {
    id: 'books',
    label: 'Books',
    description: 'Not configured.',
    configured: false,
    enabled: false,
  },
];

const USERS: readonly FeatureAccessUser[] = [
  {
    subject: 'plex:1',
    provider: 'plex',
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'admin',
    signedIn: true,
    deniedFeatureIds: [],
  },
  {
    subject: 'plex:2',
    provider: 'plex',
    username: 'bob',
    email: 'bob@example.com',
    thumb: null,
    role: 'user',
    signedIn: true,
    deniedFeatureIds: ['music'],
  },
  {
    subject: 'oidc:3',
    provider: 'oidc',
    username: 'carol',
    email: null,
    thumb: null,
    role: 'user',
    signedIn: false,
    deniedFeatureIds: [],
  },
];

function csrfHeader(init: RequestInit | undefined): string | undefined {
  return (init?.headers as Record<string, string> | undefined)?.['X-CSRF-Token'];
}

describe('SignInSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps client secret write-only, saves OIDC patch with CSRF, tests discovery, and copies redirect URI', async () => {
    const { calls } = stubFetch({
      'GET /api/admin/auth-providers/oidc': BASE_OIDC,
      'PUT /api/admin/auth-providers/oidc': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as UpdateOidcConfig;
        return {
          ...BASE_OIDC,
          ...body,
          secretSet: true,
        };
      },
      'POST /api/admin/auth-providers/oidc/test': {
        ok: true,
        issuer: BASE_OIDC.issuer,
        authorizationEndpoint: 'https://auth.example.com/a',
        tokenEndpoint: 'https://auth.example.com/t',
        jwksUri: 'https://auth.example.com/j',
        userinfoEndpoint: null,
        endSessionEndpoint: null,
        pkceS256: true,
        tokenAuthMethods: ['client_secret_basic'],
      },
    });

    const { user } = renderWithProviders(<SignInSection csrfToken="csrf-oidc-1" />);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const secretInput = (await screen.findByLabelText('Client secret')) as HTMLInputElement;
    // Write-only: never pre-filled from server even when secretSet is true
    expect(secretInput.value).toBe('');
    expect(secretInput.type).toBe('password');
    expect(screen.getByText('Set. The stored value is never shown.')).toBeTruthy();

    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    // Clearing allowedGroups while autoRegister + enabled are on shows open-registration warning
    const allowedGroupsInput = screen.getByLabelText('Allowed groups') as HTMLInputElement;
    await user.clear(allowedGroupsInput);
    expect(
      screen.getByText(
        /OIDC auto-register is on with no allowed groups: anyone who can sign in to the identity provider gets an account/,
      ),
    ).toBeTruthy();

    // Update label and type a replacement secret
    const labelInput = screen.getByLabelText('Button label') as HTMLInputElement;
    await user.clear(labelInput);
    await user.type(labelInput, 'Pocket ID');
    await user.type(secretInput, 'super-secret-value');

    expect(saveBtn.disabled).toBe(false);
    await user.click(saveBtn);

    expect(await screen.findByText('Sign-in settings saved')).toBeTruthy();
    // Secret input resets to empty after save and is never echoed in DOM text
    expect(secretInput.value).toBe('');
    expect(document.body.textContent).not.toContain('super-secret-value');

    const putCall = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/admin/auth-providers/oidc',
    );
    expect(putCall).toBeDefined();
    expect(csrfHeader(putCall?.init)).toBe('csrf-oidc-1');
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({
      label: 'Pocket ID',
      allowedGroups: [],
      clientSecret: 'super-secret-value',
    });

    // Test discovery
    await user.click(screen.getByRole('button', { name: 'Test discovery' }));
    expect(await screen.findByText(/Discovery worked for/)).toBeTruthy();
    const testCall = calls.find(
      (c) => c.method === 'POST' && c.path === '/api/admin/auth-providers/oidc/test',
    );
    expect(testCall).toBeDefined();
    expect(csrfHeader(testCall?.init)).toBe('csrf-oidc-1');

    // Copy redirect URI
    await user.click(screen.getByRole('button', { name: 'Copy redirect URI' }));
    expect(writeText).toHaveBeenCalledWith(BASE_OIDC.redirectUri);
    expect(await screen.findByText('Copied')).toBeTruthy();
  });

  it('toggles OIDC enabled switch, renders env-locked fields readOnly, and handles errors', async () => {
    stubFetch({
      'GET /api/admin/auth-providers/oidc': {
        ...BASE_OIDC,
        envLocked: ['issuer', 'clientSecret'],
      },
      'PUT /api/admin/auth-providers/oidc': errorResponse(400, 'Issuer must be https'),
    });

    const { user } = renderWithProviders(<SignInSection csrfToken="csrf-oidc-2" />);

    const issuerInput = (await screen.findByLabelText('Issuer URL')) as HTMLInputElement;
    expect(issuerInput.readOnly).toBe(true);

    const enabledSwitch = screen.getByRole('switch', { name: 'Enable OpenID Connect sign-in' });
    await user.click(enabledSwitch);
    expect(enabledSwitch.getAttribute('aria-checked')).toBe('false');

    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    await user.click(saveBtn);

    expect(await screen.findByText('Issuer must be https')).toBeTruthy();
    expect(saveBtn.disabled).toBe(false);
  });

  it('shows inline alert when OIDC config fails to load', async () => {
    stubFetch({
      'GET /api/admin/auth-providers/oidc': errorResponse(500, 'OIDC config unavailable'),
    });

    renderWithProviders(<SignInSection csrfToken="csrf-oidc-err" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('OIDC config unavailable');
  });
});

describe('SignInSecuritySection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('toggles admin MFA and provider MFA switches via PUT /api/admin/general with CSRF', async () => {
    let state: AdminGeneralSettings = { ...BASE_GENERAL };
    const { calls } = stubFetch({
      'GET /api/admin/general': () => state,
      'PUT /api/admin/general': (init: RequestInit | undefined) => {
        const patch = JSON.parse(String(init?.body ?? '{}')) as UpdateGeneralSettings;
        state = {
          ...state,
          requireAdminMfa: patch.requireAdminMfa ?? state.requireAdminMfa,
          trustProviderMfa: patch.trustProviderMfa ?? state.trustProviderMfa,
        };
        return state;
      },
    });

    const { user } = renderWithProviders(<SignInSecuritySection csrfToken="csrf-mfa-1" />);

    const requireSwitch = await screen.findByRole('switch', {
      name: 'Require authenticator codes for admins',
    });
    const trustSwitch = screen.getByRole('switch', {
      name: "Trust the identity provider's own second step when it reports one",
    });

    expect(requireSwitch.getAttribute('aria-checked')).toBe('false');
    expect(trustSwitch.getAttribute('aria-checked')).toBe('true');

    await user.click(requireSwitch);
    await waitFor(() => {
      expect(requireSwitch.getAttribute('aria-checked')).toBe('true');
    });

    await user.click(trustSwitch);
    await waitFor(() => {
      expect(trustSwitch.getAttribute('aria-checked')).toBe('false');
    });

    const putCalls = calls.filter((c) => c.method === 'PUT' && c.path === '/api/admin/general');
    expect(putCalls).toHaveLength(2);
    expect(csrfHeader(putCalls[0]?.init)).toBe('csrf-mfa-1');
    expect(JSON.parse(String(putCalls[0]?.init?.body))).toEqual({ requireAdminMfa: true });
    expect(JSON.parse(String(putCalls[1]?.init?.body))).toEqual({ trustProviderMfa: false });
  });

  it('shows load error and surfaces toast on save failure without locking switches', async () => {
    stubFetch({
      'GET /api/admin/general': BASE_GENERAL,
      'PUT /api/admin/general': errorResponse(500, 'Settings write failed'),
    });

    const { user } = renderWithProviders(<SignInSecuritySection csrfToken="csrf-mfa-2" />);
    const requireSwitch = (await screen.findByRole('switch', {
      name: 'Require authenticator codes for admins',
    })) as HTMLButtonElement;

    await user.click(requireSwitch);

    expect(await screen.findByText('Settings write failed')).toBeTruthy();
    expect(requireSwitch.disabled).toBe(false);
    expect(requireSwitch.getAttribute('aria-checked')).toBe('false');
  });

  it('renders alert when general settings fail to load', async () => {
    stubFetch({
      'GET /api/admin/general': errorResponse(503, 'General store down'),
    });

    renderWithProviders(<SignInSecuritySection csrfToken="csrf-mfa-err" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('General store down');
  });
});

describe('FeatureAccessSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('toggles per-user feature denial switches and leaves admin switches disabled', async () => {
    let users = [...USERS];
    const { calls } = stubFetch({
      'GET /api/admin/feature-access': () => ({ users }),
      'GET /api/admin/features': { features: FEATURES },
      'PUT /api/admin/feature-access/plex%3A2': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as SetFeatureAccessRequest;
        users = users.map((u) =>
          u.subject === 'plex:2' ? { ...u, deniedFeatureIds: body.deniedFeatureIds } : u,
        );
        return { users };
      },
    });

    const { user } = renderWithProviders(<FeatureAccessSection csrfToken="csrf-fa-1" />);

    expect(await screen.findByText('Select a user to manage feature access.')).toBeTruthy();

    // Admin user's switches are disabled
    await user.click(await screen.findByRole('button', { name: 'alice' }));
    const adminList = screen.getByRole('list', { name: 'Denied features for alice' });
    const adminSwitches = within(adminList).getAllByRole('switch') as HTMLButtonElement[];
    expect(adminSwitches.every((sw) => sw.disabled)).toBe(true);

    // Non-admin user bob: deny movies_tv (music is already denied)
    await user.click(screen.getByRole('button', { name: 'bob' }));
    const bobList = screen.getByRole('list', { name: 'Denied features for bob' });
    const moviesSwitch = within(bobList).getByRole('switch', { name: 'Movies & TV' });
    expect(moviesSwitch.getAttribute('aria-checked')).toBe('false');

    await user.click(moviesSwitch);

    await waitFor(() => {
      expect(moviesSwitch.getAttribute('aria-checked')).toBe('true');
    });

    const putCall = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/admin/feature-access/plex%3A2',
    );
    expect(putCall).toBeDefined();
    expect(csrfHeader(putCall?.init)).toBe('csrf-fa-1');
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({
      deniedFeatureIds: ['music', 'movies_tv'],
    });
  });

  it('supports bulk selection and bulk deny/allow via PUT /api/admin/feature-access/bulk', async () => {
    const { calls } = stubFetch({
      'GET /api/admin/feature-access': { users: USERS },
      'GET /api/admin/features': { features: FEATURES },
      'PUT /api/admin/feature-access/bulk': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as BulkFeatureAccessRequest;
        const nextUsers = USERS.map((u) => {
          if (u.role === 'admin' || !body.subjects.includes(u.subject)) return u;
          const denied = body.denied
            ? Array.from(new Set([...u.deniedFeatureIds, body.featureId]))
            : u.deniedFeatureIds.filter((id) => id !== body.featureId);
          return { ...u, deniedFeatureIds: denied };
        });
        return { users: nextUsers, skipped: [] };
      },
    });

    const { user } = renderWithProviders(<FeatureAccessSection csrfToken="csrf-fa-2" />);

    await user.click(await screen.findByRole('button', { name: 'Select' }));

    const region = screen.getByRole('region', { name: 'Bulk feature access actions' });
    expect(within(region).getByText('0 selected')).toBeTruthy();

    // Admin has no checkbox; selecting bob yields mixed Select all
    expect(screen.queryByLabelText('Select alice')).toBeNull();
    await user.click(screen.getByLabelText('Select bob'));
    const selectAll = screen.getByLabelText('Select all') as HTMLInputElement;
    expect(selectAll.getAttribute('aria-checked')).toBe('mixed');

    // Select all selects bob and carol
    await user.click(selectAll);
    expect(selectAll.getAttribute('aria-checked')).toBe('true');
    expect(within(region).getByText('2 selected')).toBeTruthy();

    // Pick Music and click Deny
    await user.selectOptions(within(region).getByLabelText('Feature'), 'music');
    await user.click(within(region).getByRole('button', { name: 'Deny' }));

    expect(await screen.findByText('Denied Music for 2 people')).toBeTruthy();

    const bulkCall = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/admin/feature-access/bulk',
    );
    expect(bulkCall).toBeDefined();
    expect(csrfHeader(bulkCall?.init)).toBe('csrf-fa-2');
    expect(JSON.parse(String(bulkCall?.init?.body))).toEqual({
      subjects: ['plex:2', 'oidc:3'],
      featureId: 'music',
      denied: true,
    });

    await user.click(within(region).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('region', { name: 'Bulk feature access actions' })).toBeNull();
  });

  it('retries after load failure and handles empty users list', async () => {
    let attempt = 0;
    stubFetch({
      'GET /api/admin/feature-access': () => {
        attempt += 1;
        if (attempt === 1) {
          return errorResponse(500, 'Directory down');
        }
        return { users: [] };
      },
      'GET /api/admin/features': { features: FEATURES },
    });

    const { user } = renderWithProviders(<FeatureAccessSection csrfToken="csrf-fa-3" />);

    expect((await screen.findByRole('alert')).textContent).toContain('Directory down');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No users found.')).toBeTruthy();
  });
});
