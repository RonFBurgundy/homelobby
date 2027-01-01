// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { ConnectedSecurityTab, SecurityPanel } from '../../../views/account/SecurityTab';

const GUIDES_CONFIG = {
  senderEmail: null,
  ereaderSendingEnabled: false,
  maxAttachmentMb: 25,
  authenticatorRecommended: true,
};

const TOTP_SETUP = {
  otpauthUri: 'otpauth://totp/HomeLobby:alice?secret=JBSWY3DPEHPK3PXP&issuer=HomeLobby',
  secretBase32: 'JBSWY3DPEHPK3PXP',
};

const INITIAL_CODES = ['ABCDE-FGHJK', 'MNPQR-STUVW'];
const REGENERATED_CODES = ['11111-22222', '33333-44444'];

describe('ConnectedSecurityTab and SecurityPanel interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('set up authenticator: POST setup, shows secret & QR, bad code shows error, valid code POSTs confirm and displays recovery codes once', async () => {
    let enabled = false;
    let confirmCalls = 0;

    const { calls, mock } = stubFetch({
      'GET /api/guides/config': GUIDES_CONFIG,
      'POST /api/account/totp/setup': TOTP_SETUP,
    });
    const baseImpl = mock.getMockImplementation();
    mock.mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const parsed = new URL(url, 'http://localhost');
      if (method === 'GET' && parsed.pathname === '/api/account/totp') {
        calls.push({ method, path: parsed.pathname, url, init });
        return new Response(
          JSON.stringify({ enabled, setupPending: false, recoveryCodesRemaining: enabled ? 2 : 0 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (method === 'POST' && parsed.pathname === '/api/account/totp/confirm') {
        calls.push({ method, path: parsed.pathname, url, init });
        confirmCalls += 1;
        if (confirmCalls === 1) {
          return new Response(JSON.stringify({ error: 'Invalid authenticator code.' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        enabled = true;
        return new Response(JSON.stringify({ recoveryCodes: INITIAL_CODES }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (!baseImpl) throw new Error(`Missing handler for ${method} ${parsed.pathname}`);
      return baseImpl(input, init);
    });

    const onCodesSaved = vi.fn();
    const { user } = renderWithProviders(
      <ConnectedSecurityTab csrfToken="csrf-sec-1" onCodesSaved={onCodesSaved} />,
    );

    const beginBtn = await screen.findByRole('button', { name: 'Set up authenticator app' });
    await user.click(beginBtn);

    // Setup step shows manual key and QR image
    const setupKey = await screen.findByLabelText('Setup key');
    expect(setupKey.textContent).toBe('JBSW Y3DP EHPK 3PXP');
    await waitFor(() => {
      expect(screen.getByAltText('QR code for your authenticator app')).toBeTruthy();
    });

    const setupCall = calls.find((c) => c.method === 'POST' && c.path === '/api/account/totp/setup');
    expect(setupCall).toBeDefined();
    expect((setupCall?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-sec-1');

    // Enter a bad 6-digit code -> inline error keeps setup open
    await user.type(screen.getByLabelText('Authenticator code'), '000000');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Invalid authenticator code.');
    expect(screen.getByLabelText('Setup key')).toBeTruthy();

    // Enter valid 6-digit code -> recovery codes shown once
    await user.type(screen.getByLabelText('Authenticator code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));

    expect(await screen.findByText('ABCDE-FGHJK')).toBeTruthy();
    expect(screen.getByText('MNPQR-STUVW')).toBeTruthy();

    const confirmCall = calls.filter((c) => c.method === 'POST' && c.path === '/api/account/totp/confirm')[1];
    expect(JSON.parse(String(confirmCall?.init?.body))).toEqual({ code: '123456' });

    // Confirm saved -> hides codes, reloads TOTP status as On, invokes onCodesSaved
    await user.click(screen.getByRole('button', { name: 'I have saved them' }));
    expect(await screen.findByText(/2 recovery codes left\./)).toBeTruthy();
    expect(screen.queryByText('ABCDE-FGHJK')).toBeNull();
    expect(onCodesSaved).toHaveBeenCalledTimes(1);
  });

  it('regenerate recovery codes: prompts for code, POSTs /api/account/totp/recovery-codes, shows new codes once', async () => {
    const { calls } = stubFetch({
      'GET /api/account/totp': { enabled: true, setupPending: false, recoveryCodesRemaining: 2 },
      'GET /api/guides/config': GUIDES_CONFIG,
      'POST /api/account/totp/recovery-codes': { recoveryCodes: REGENERATED_CODES },
    });

    const { user } = renderWithProviders(<ConnectedSecurityTab csrfToken="csrf-sec-2" />);

    const regenBtn = await screen.findByRole('button', { name: 'New recovery codes' });
    await user.click(regenBtn);

    expect(
      screen.getByText('Enter a code to replace your recovery codes. The old ones stop working.'),
    ).toBeTruthy();

    await user.type(screen.getByLabelText('Authenticator code'), '654321');
    await user.click(screen.getByRole('button', { name: 'Make new codes' }));

    expect(await screen.findByText('11111-22222')).toBeTruthy();
    expect(screen.getByText('33333-44444')).toBeTruthy();

    const regenCall = calls.find(
      (c) => c.method === 'POST' && c.path === '/api/account/totp/recovery-codes',
    );
    expect(regenCall).toBeDefined();
    expect(JSON.parse(String(regenCall?.init?.body))).toEqual({ code: '654321' });
    expect((regenCall?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-sec-2');

    // Dismissing hides the one-time codes list
    await user.click(screen.getByRole('button', { name: 'I have saved them' }));
    expect(await screen.findByText(/2 recovery codes left\./)).toBeTruthy();
    expect(screen.queryByText('11111-22222')).toBeNull();
  });

  it('turn off authenticator: prompts for proof, POSTs /api/account/totp/disable, transitions to Off', async () => {
    const { calls } = stubFetch({
      'GET /api/account/totp': { enabled: true, setupPending: false, recoveryCodesRemaining: 2 },
      'GET /api/guides/config': GUIDES_CONFIG,
      'POST /api/account/totp/disable': { ok: true },
    });

    const { user } = renderWithProviders(<ConnectedSecurityTab csrfToken="csrf-sec-3" />);

    await user.click(await screen.findByRole('button', { name: 'Turn off' }));
    expect(screen.getByText('Enter a code to turn off the authenticator app.')).toBeTruthy();

    await user.type(screen.getByLabelText('Authenticator code'), '777888');
    await user.click(screen.getByRole('button', { name: 'Turn off' }));

    expect(await screen.findByRole('button', { name: 'Set up authenticator app' })).toBeTruthy();

    const disableCall = calls.find((c) => c.method === 'POST' && c.path === '/api/account/totp/disable');
    expect(disableCall).toBeDefined();
    expect(JSON.parse(String(disableCall?.init?.body))).toEqual({ code: '777888' });
  });

  it('reauth_required error shows Sign out and sign in again button and calls onSignOut', async () => {
    const onSignOut = vi.fn();
    const { mock } = stubFetch({
      'GET /api/account/totp': { enabled: false, setupPending: false, recoveryCodesRemaining: 0 },
      'GET /api/guides/config': GUIDES_CONFIG,
    });
    const baseImpl = mock.getMockImplementation();
    mock.mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const parsed = new URL(url, 'http://localhost');
      if (method === 'POST' && parsed.pathname === '/api/account/totp/setup') {
        return new Response(
          JSON.stringify({
            error: 'Sign in again to change security settings.',
            code: 'reauth_required',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (!baseImpl) throw new Error(`Missing handler for ${method} ${parsed.pathname}`);
      return baseImpl(input, init);
    });

    const { user } = renderWithProviders(
      <ConnectedSecurityTab csrfToken="csrf-sec-4" onSignOut={onSignOut} />,
    );

    await user.click(await screen.findByRole('button', { name: 'Set up authenticator app' }));

    const reauthBtn = await screen.findByRole('button', { name: 'Sign out and sign in again' });
    await user.click(reauthBtn);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('SecurityPanel cancel buttons invoke onCancelSetup and onCancelAsk', async () => {
    const onCancelSetup = vi.fn();
    const onCancelAsk = vi.fn();
    const noop = (): void => undefined;

    const { user, rerender } = renderWithProviders(
      <SecurityPanel
        view={{ kind: 'setup', ...TOTP_SETUP }}
        pending={false}
        error={null}
        onBegin={noop}
        onConfirm={noop}
        onCancelSetup={onCancelSetup}
        onDismissCodes={noop}
        onAsk={noop}
        onCancelAsk={onCancelAsk}
        onProof={noop}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancelSetup).toHaveBeenCalledTimes(1);

    rerender(
      <SecurityPanel
        view={{ kind: 'ask', action: 'regenerate', recoveryCodesRemaining: 2 }}
        pending={false}
        error={null}
        onBegin={noop}
        onConfirm={noop}
        onCancelSetup={noop}
        onDismissCodes={noop}
        onAsk={noop}
        onCancelAsk={onCancelAsk}
        onProof={noop}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancelAsk).toHaveBeenCalledTimes(1);
  });

  it('a rejected code keeps the prompt open; new codes can then be copied and downloaded', async () => {
    let attempts = 0;
    stubFetch({
      'GET /api/account/totp': { enabled: true, setupPending: false, recoveryCodesRemaining: 1 },
      'GET /api/guides/config': GUIDES_CONFIG,
      'POST /api/account/totp/recovery-codes': () => {
        attempts += 1;
        return attempts === 1
          ? errorResponse(400, 'That code did not work.')
          : { recoveryCodes: REGENERATED_CODES };
      },
    });
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:codes');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    const { user } = renderWithProviders(<ConnectedSecurityTab csrfToken="csrf-sec-5" />);
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    await user.click(await screen.findByRole('button', { name: 'New recovery codes' }));
    await user.type(screen.getByLabelText('Authenticator code'), '111111');
    await user.click(screen.getByRole('button', { name: 'Make new codes' }));
    expect((await screen.findByRole('alert')).textContent).toContain('That code did not work.');

    await user.type(screen.getByLabelText('Authenticator code'), '222222');
    await user.click(screen.getByRole('button', { name: 'Make new codes' }));

    await user.click(await screen.findByRole('button', { name: 'Copy' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(REGENERATED_CODES.join('\n'));

    await user.click(screen.getByRole('button', { name: 'Download .txt' }));
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(anchorClick).toHaveBeenCalledTimes(1);
    expect(revokeUrl).toHaveBeenCalledWith('blob:codes');
  });
});
