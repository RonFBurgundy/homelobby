// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthProviderSummary } from '@homelobby/shared';
import { useAuth } from '../../../../hooks/useAuth';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { CodeProofForm } from '../../../views/CodeProofForm';
import { LoginView } from '../../../views/LoginView';

const REDIRECT_PROVIDER: AuthProviderSummary = {
  id: 'plex',
  label: 'Plex',
  kind: 'redirect',
};

const CODE_PROVIDER: AuthProviderSummary = {
  id: 'fake-code',
  label: 'Fake Code',
  kind: 'code',
};

const CREDENTIALS_PROVIDER: AuthProviderSummary = {
  id: 'fake',
  label: 'Fake Server',
  kind: 'credentials',
};

const TEST_USER = {
  id: 1,
  plexUserId: 'plex-1',
  authProvider: 'plex',
  subject: 'plex:plex-1',
  username: 'alice',
  email: 'alice@example.com',
  thumb: null,
  role: 'user' as const,
};

function LoginHarness(): JSX.Element {
  const auth = useAuth();
  if (auth.status === 'authenticated' && auth.user) {
    return <p role="status">Signed in as {auth.user.username}</p>;
  }
  const viewStatus =
    auth.status === 'signing_in' || auth.status === 'mfa_required'
      ? auth.status
      : 'unauthenticated';
  return (
    <LoginView
      status={viewStatus}
      authUrl={auth.authUrl}
      codeChallenge={auth.codeChallenge}
      error={auth.error}
      providers={auth.providers}
      providersLoading={auth.providersLoading}
      onSignIn={(providerId) => {
        void auth.signInWith(providerId);
      }}
      onCredentials={auth.signInWithCredentials}
      onCancel={auth.cancelSignIn}
      onMfaSubmit={auth.submitMfa}
    />
  );
}

describe('LoginView and CodeProofForm interactions', () => {
  afterEach(() => {
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('redirect provider button POSTs /api/auth/:provider/start and redirects', async () => {
    const assignSpy = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const { calls } = stubFetch({
      'GET /api/auth/me': { authenticated: false, user: null },
      'GET /api/auth/providers': { providers: [REDIRECT_PROVIDER, CREDENTIALS_PROVIDER] },
      'POST /api/auth/plex/start': {
        clientRef: 'pin-42',
        authUrl: 'https://app.plex.tv/auth#?pin=42',
      },
    });

    const { user } = renderWithProviders(<LoginHarness />);

    const plexBtn = await screen.findByRole('button', { name: /sign in with plex/i });
    await user.click(plexBtn);

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.path === '/api/auth/plex/start')).toBe(true);
    });
    await waitFor(() => expect(assignSpy).toHaveBeenCalledWith('https://app.plex.tv/auth#?pin=42'));
  });

  it('code provider button POSTs /api/auth/:provider/start, renders code challenge, and Cancel stops waiting', async () => {
    const { calls } = stubFetch({
      'GET /api/auth/me': { authenticated: false, user: null },
      'GET /api/auth/providers': { providers: [REDIRECT_PROVIDER, CODE_PROVIDER] },
      'POST /api/auth/fake-code/start': {
        clientRef: 'qc-9',
        code: '482913',
        expiresInSeconds: 300,
        instructions: 'Open Settings, then Quick Connect.',
      },
    });

    const { user } = renderWithProviders(<LoginHarness />);

    const codeBtn = await screen.findByRole('button', { name: 'Use Fake Code' });
    await user.click(codeBtn);

    expect(await screen.findByText('482913')).toBeTruthy();
    expect(screen.getByText('Open Settings, then Quick Connect.')).toBeTruthy();
    expect(screen.getByText(/Code expires in/i)).toBeTruthy();

    const startCall = calls.find((c) => c.method === 'POST' && c.path === '/api/auth/fake-code/start');
    expect(startCall).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Use Fake Code' })).toBeTruthy();
  });

  it('credentials provider submits POST /api/auth/:provider/credentials, disables while in flight, and enters MFA step', async () => {
    let resolveCreds: ((res: Response) => void) | undefined;
    const { calls, mock } = stubFetch({
      'GET /api/auth/me': { authenticated: false, user: null },
      'GET /api/auth/providers': { providers: [CREDENTIALS_PROVIDER] },
    });
    const baseFetch = mock.getMockImplementation();
    mock.mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const parsed = new URL(url, 'http://localhost');
      if (method === 'POST' && parsed.pathname === '/api/auth/fake/credentials') {
        calls.push({ method, path: parsed.pathname, url, init });
        return new Promise<Response>((resolve) => {
          resolveCreds = resolve;
        });
      }
      if (!baseFetch) throw new Error(`Missing base fetch for ${method} ${parsed.pathname}`);
      return baseFetch(input, init);
    });

    const { user } = renderWithProviders(<LoginHarness />);

    const usernameInput = (await screen.findByLabelText('Username')) as HTMLInputElement;
    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;
    const submitBtn = screen.getByRole('button', { name: /sign in with fake server/i }) as HTMLButtonElement;

    await user.type(usernameInput, 'alice');
    await user.type(passwordInput, 'secret-pass');
    await user.click(submitBtn);

    expect(usernameInput.disabled).toBe(true);
    expect(passwordInput.disabled).toBe(true);
    expect(submitBtn.disabled).toBe(true);
    expect(screen.getByRole('button', { name: /signing in/i })).toBeTruthy();

    const credsCall = calls.find((c) => c.method === 'POST' && c.path === '/api/auth/fake/credentials');
    expect(credsCall).toBeDefined();
    expect(JSON.parse(String(credsCall?.init?.body))).toEqual({
      username: 'alice',
      password: 'secret-pass',
    });

    resolveCreds?.(
      new Response(JSON.stringify({ status: 'mfa_required' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    expect(await screen.findByText('Two-step verification')).toBeTruthy();
  });

  it('authenticator code entry requires 6 digits, POSTs /api/auth/mfa/verify, and shows error on bad code', async () => {
    let mfaAttempt = 0;
    const { calls, mock } = stubFetch({
      'GET /api/auth/me': { authenticated: true, user: TEST_USER, csrfToken: 'csrf-1', mfaSetupRequired: false },
    });
    mock.mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const parsed = new URL(url, 'http://localhost');
      calls.push({ method, path: parsed.pathname, url, init });
      if (method === 'GET' && parsed.pathname === '/api/auth/me') {
        return new Response(JSON.stringify({ authenticated: false, user: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'GET' && parsed.pathname === '/api/auth/providers') {
        return new Response(JSON.stringify({ providers: [CREDENTIALS_PROVIDER] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'POST' && parsed.pathname === '/api/auth/fake/credentials') {
        return new Response(JSON.stringify({ status: 'mfa_required' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'POST' && parsed.pathname === '/api/auth/mfa/verify') {
        mfaAttempt += 1;
        if (mfaAttempt === 1) {
          return new Response(JSON.stringify({ error: 'That code did not work.' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({ status: 'authenticated', user: TEST_USER, csrfToken: 'csrf-ok' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unmatched fetch: ${method} ${parsed.pathname}`);
    });

    const { user } = renderWithProviders(<LoginHarness />);

    await user.type(await screen.findByLabelText('Username'), 'alice');
    await user.type(screen.getByLabelText('Password'), 'secret-pass');
    await user.click(screen.getByRole('button', { name: /sign in with fake server/i }));

    const codeInput = (await screen.findByLabelText('Authenticator code')) as HTMLInputElement;
    const verifyBtn = screen.getByRole('button', { name: 'Verify and sign in' }) as HTMLButtonElement;
    expect(verifyBtn.disabled).toBe(true);

    // 5 digits stay disabled
    await user.type(codeInput, '12345');
    expect(verifyBtn.disabled).toBe(true);

    // 6th digit enables submission
    await user.type(codeInput, '6');
    expect(verifyBtn.disabled).toBe(false);
    await user.click(verifyBtn);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('That code did not work.');

    const mfaCalls = calls.filter((c) => c.method === 'POST' && c.path === '/api/auth/mfa/verify');
    expect(mfaCalls).toHaveLength(1);
    expect(JSON.parse(String(mfaCalls[0]?.init?.body))).toEqual({ code: '123456' });

    // Retry with the valid 6-digit code
    await user.type(screen.getByLabelText('Authenticator code'), '654321');
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }));

    expect(await screen.findByText('Signed in as alice')).toBeTruthy();
  });

  it('CodeProofForm supports recovery-code path and disables controls while submitting', async () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();

    const { user, rerender } = renderWithProviders(
      <CodeProofForm
        idPrefix="mfa"
        submitLabel="Verify and sign in"
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Use a recovery code' }));
    const recoveryInput = screen.getByLabelText('Recovery code') as HTMLInputElement;
    const submitBtn = screen.getByRole('button', { name: 'Verify and sign in' }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    // Too short (< 8 non-separator chars)
    await user.type(recoveryInput, 'ABC-DEF');
    expect(submitBtn.disabled).toBe(true);

    await user.clear(recoveryInput);
    await user.type(recoveryInput, 'ABCDE-FGHJK');
    expect(submitBtn.disabled).toBe(false);

    await user.click(submitBtn);
    expect(onSubmit).toHaveBeenCalledWith({ recoveryCode: 'ABCDE-FGHJK' });

    // Re-render in pending state to assert all controls are disabled
    rerender(
      <CodeProofForm
        idPrefix="mfa"
        submitLabel="Verify and sign in"
        initialMode="recovery"
        pending
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );

    expect((screen.getByLabelText('Recovery code') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Checking…' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Use an authenticator code instead' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    // Also verify switching back to authenticator code when idle
    rerender(
      <CodeProofForm
        idPrefix="mfa"
        submitLabel="Verify and sign in"
        initialMode="recovery"
        pending={false}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Use an authenticator code instead' }));
    expect(screen.getByLabelText('Authenticator code')).toBeTruthy();
  });

  it('a failed provider start shows the error and leaves the button usable', async () => {
    const { calls } = stubFetch({
      'GET /api/auth/me': { authenticated: false, user: null },
      'GET /api/auth/providers': { providers: [REDIRECT_PROVIDER] },
      'POST /api/auth/plex/start': () => errorResponse(502, 'Plex is unreachable.'),
    });

    const { user } = renderWithProviders(<LoginHarness />);
    await user.click(await screen.findByRole('button', { name: /sign in with plex/i }));

    expect((await screen.findByRole('alert')).textContent).toContain('Plex is unreachable.');
    await user.click(screen.getByRole('button', { name: /sign in with plex/i }));
    await waitFor(() => {
      expect(calls.filter((c) => c.path === '/api/auth/plex/start')).toHaveLength(2);
    });
  });

  it('a recovery code completes the second step via POST /api/auth/mfa/verify', async () => {
    const { calls } = stubFetch({
      'GET /api/auth/me': { authenticated: false, user: null },
      'GET /api/auth/providers': { providers: [CREDENTIALS_PROVIDER] },
      'POST /api/auth/fake/credentials': { status: 'mfa_required' },
      'POST /api/auth/mfa/verify': { status: 'authenticated', user: TEST_USER, csrfToken: 'csrf-ok' },
    });

    const { user } = renderWithProviders(<LoginHarness />);
    await user.type(await screen.findByLabelText('Username'), 'alice');
    await user.type(screen.getByLabelText('Password'), 'secret-pass');
    await user.click(screen.getByRole('button', { name: /sign in with fake server/i }));

    await user.click(await screen.findByRole('button', { name: 'Use a recovery code' }));
    await user.type(screen.getByLabelText('Recovery code'), 'ABCDE-FGHJK');
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }));

    expect(await screen.findByText('Signed in as alice')).toBeTruthy();
    const verify = calls.find((c) => c.path === '/api/auth/mfa/verify');
    expect(JSON.parse(String(verify?.init?.body))).toEqual({ recoveryCode: 'ABCDE-FGHJK' });
  });
});
