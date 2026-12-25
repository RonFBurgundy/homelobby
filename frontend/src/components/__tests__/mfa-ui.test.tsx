import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LoginView } from '../views/LoginView';
import { CodeProofForm } from '../views/CodeProofForm';
import { SecurityPanel, type SecurityPanelProps } from '../views/account/SecurityTab';
import { AuthenticatorResetList } from '../../settings/AuthenticatorResetSection';
import { SignInSecurityForm } from '../../settings/SignInSecuritySection';
import { createDefaultAccountSections } from '../../account/registry';

const noop = (): void => undefined;
const asyncNoop = (): Promise<void> => Promise.resolve();

function panel(over: Partial<SecurityPanelProps>): string {
  return renderToStaticMarkup(
    <SecurityPanel
      view={{ kind: 'off' }}
      pending={false}
      error={null}
      onBegin={noop}
      onConfirm={noop}
      onCancelSetup={noop}
      onDismissCodes={noop}
      onAsk={noop}
      onCancelAsk={noop}
      onProof={noop}
      {...over}
    />,
  );
}

describe('MFA code screen on the login page', () => {
  it('asks for the code with one-time-code autofill and offers a recovery code', () => {
    const html = renderToStaticMarkup(
      <LoginView
        status="mfa_required"
        authUrl={null}
        error="That code did not work. Try again."
        providers={[{ id: 'plex', label: 'Plex', kind: 'redirect' }]}
        onSignIn={noop}
        onCredentials={asyncNoop}
        onCancel={noop}
        onMfaSubmit={asyncNoop}
      />,
    );
    expect(html).toContain('Two-step verification');
    expect(html).toContain('autoComplete="one-time-code"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('Use a recovery code');
    expect(html).toContain('That code did not work. Try again.');
    expect(html).toContain('Verify and sign in');
    expect(html).not.toContain('Sign in with');
  });

  it('can start in recovery-code mode and omits the switch when code-only', () => {
    const recovery = renderToStaticMarkup(
      <CodeProofForm idPrefix="t" submitLabel="Go" initialMode="recovery" onSubmit={noop} />,
    );
    expect(recovery).toContain('Recovery code');
    expect(recovery).toContain('Use an authenticator code instead');
    const codeOnly = renderToStaticMarkup(<CodeProofForm idPrefix="t" submitLabel="Go" codeOnly onSubmit={noop} />);
    expect(codeOnly).not.toContain('recovery code');
  });
});

describe('Security tab', () => {
  it('is registered as a standalone account section', () => {
    const section = createDefaultAccountSections().get('security');
    expect(section?.label).toBe('Security');
    expect(section?.standalone).toBe(true);
  });

  it('offers setup when off', () => {
    const html = panel({});
    expect(html).toContain('Set up authenticator app');
    expect(html).toContain('Off');
  });

  it('shows the QR slot, the manual key and a code field during setup', () => {
    const html = panel({
      view: { kind: 'setup', otpauthUri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP', secretBase32: 'JBSWY3DPEHPK3PXP' },
      renderQr: () => <div data-testid="qr" />,
    });
    expect(html).toContain('data-testid="qr"');
    expect(html).toContain('JBSW Y3DP EHPK 3PXP');
    expect(html).toContain('autoComplete="one-time-code"');
    expect(html).not.toContain('Use a recovery code');
  });

  it('lists recovery codes once with copy and download actions', () => {
    const html = panel({ view: { kind: 'codes', recoveryCodes: ['ABCDE-FGHJK', 'MNPQR-STUVW'] } });
    expect(html).toContain('ABCDE-FGHJK');
    expect(html).toContain('MNPQR-STUVW');
    expect(html).toContain('Copy');
    expect(html).toContain('Download .txt');
    expect(html).toContain('I have saved them');
  });

  it('shows remaining codes and the disable and regenerate actions when on', () => {
    const html = panel({ view: { kind: 'on', recoveryCodesRemaining: 1 } });
    expect(html).toContain('1 recovery code left');
    expect(html).toContain('New recovery codes');
    expect(html).toContain('Turn off');
  });

  it('asks for a proof before disabling and shows a forced-setup notice', () => {
    const html = panel({
      view: { kind: 'ask', action: 'disable', recoveryCodesRemaining: 3 },
      error: 'That code did not work. Try again.',
      required: true,
    });
    expect(html).toContain('Enter a code to turn off the authenticator app.');
    expect(html).toContain('That code did not work. Try again.');
    expect(html).toContain('must set up an authenticator app');
  });

  it('shows a sign-out button when re-authentication is required', () => {
    const withReauth = panel({
      view: { kind: 'off' },
      error: 'Sign in again to change security settings.',
      reauthRequired: true,
      onSignOut: noop,
    });
    expect(withReauth).toContain('Sign in again to change security settings.');
    expect(withReauth).toContain('Sign out and sign in again');

    const regularError = panel({
      view: { kind: 'off' },
      error: 'Could not start setup.',
      reauthRequired: false,
      onSignOut: noop,
    });
    expect(regularError).toContain('Could not start setup.');
    expect(regularError).not.toContain('Sign out and sign in again');
    expect(regularError.indexOf('Set up authenticator app')).toBeLessThan(
      regularError.indexOf('role="alert"'),
    );
  });

  it('reserves skeleton height while loading and renders errors below forms/buttons', () => {
    const loadingHtml = panel({ view: { kind: 'loading' } });
    expect(loadingHtml).toContain('min-h-[9rem]');
    expect(loadingHtml).toContain('animate-pulse');

    const askHtml = panel({
      view: { kind: 'ask', action: 'disable', recoveryCodesRemaining: 2 },
      error: 'Invalid code',
    });
    expect(askHtml.indexOf('Turn off')).toBeLessThan(askHtml.indexOf('role="alert"'));
  });
});

describe('admin pieces', () => {
  it('renders both policy switches', () => {
    const html = renderToStaticMarkup(
      <SignInSecurityForm
        settings={{
          appName: { value: 'Home Lobby', fallback: 'Home Lobby', overridden: false },
          landingPage: null,
          requireAdminMfa: true,
          trustProviderMfa: false,
        }}
        busyKey={null}
        canSave
        onChange={noop}
      />,
    );
    expect(html).toContain('Require authenticator codes for admins');
    expect(html).toContain('Trust the identity provider');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('uppercase tracking-wider');
    expect(html).not.toContain('role="alert"');
  });

  it('lists enrolled people with a reset button each, or an empty note, without an inline alert banner', () => {
    const html = renderToStaticMarkup(
      <AuthenticatorResetList
        users={[{ userId: 4, username: 'dana', role: 'user' }]}
        busyUserId={null}
        canSave
        onReset={noop}
      />,
    );
    expect(html).toContain('Reset authenticator for dana');
    expect(html).not.toContain('role="alert"');
    const empty = renderToStaticMarkup(
      <AuthenticatorResetList users={[]} busyUserId={null} canSave onReset={noop} />,
    );
    expect(empty).toContain('Nobody has an authenticator app yet.');
  });
});
