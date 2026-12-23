import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LoginView } from '../views/LoginView';

const noop = (): void => undefined;
const asyncNoop = (): Promise<void> => Promise.resolve();

describe('LoginView providers', () => {
  it('renders a Plex button plus a credentials form for a second provider', () => {
    const html = renderToStaticMarkup(
      <LoginView
        status="unauthenticated"
        authUrl={null}
        error={null}
        providers={[
          { id: 'plex', label: 'Plex', kind: 'redirect' },
          { id: 'fake', label: 'Fake Server', kind: 'credentials' },
        ]}
        onSignIn={noop}
        onCredentials={asyncNoop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('Sign in with');
    expect(html).toContain('Plex');
    expect(html).toContain('Fake Server');
    expect(html).toContain('autoComplete="username"');
    expect(html).toContain('autoComplete="current-password"');
    expect(html).toContain('for="login-fake-username"');
    expect(html).toContain('type="password"');
  });

  it('renders only the redirect button when a single provider exists', () => {
    const html = renderToStaticMarkup(
      <LoginView
        status="unauthenticated"
        authUrl={null}
        error={null}
        providers={[{ id: 'plex', label: 'Plex', kind: 'redirect' }]}
        onSignIn={noop}
        onCredentials={asyncNoop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('Sign in with');
    expect(html).not.toContain('type="password"');
  });

  it('shows a loading state before providers arrive and the error alert', () => {
    const html = renderToStaticMarkup(
      <LoginView
        status="unauthenticated"
        authUrl={null}
        error="Invalid username or password"
        providers={[]}
        providersLoading
        onSignIn={noop}
        onCredentials={asyncNoop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('Loading sign-in options');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Invalid username or password');
  });

  it('offers a code provider as a button and shows the large code, hint and countdown while waiting', () => {
    const idle = renderToStaticMarkup(
      <LoginView
        status="unauthenticated"
        authUrl={null}
        error={null}
        providers={[
          { id: 'plex', label: 'Plex', kind: 'redirect' },
          { id: 'fake-code', label: 'Fake Code', kind: 'code' },
        ]}
        onSignIn={noop}
        onCredentials={asyncNoop}
        onCancel={noop}
      />,
    );
    expect(idle).toContain('Use Fake Code');
    expect(idle).not.toContain('type="password"');

    const waiting = renderToStaticMarkup(
      <LoginView
        status="signing_in"
        authUrl={null}
        codeChallenge={{
          providerId: 'fake-code',
          code: '482913',
          expiresAtMs: Date.now() + 299_000,
          instructions: 'Open Settings, then Quick Connect.',
        }}
        error={null}
        providers={[]}
        onSignIn={noop}
        onCredentials={asyncNoop}
        onCancel={noop}
      />,
    );
    expect(waiting).toContain('482913');
    expect(waiting).toContain('font-mono');
    expect(waiting).toContain('Open Settings, then Quick Connect.');
    expect(waiting).toContain('Code expires in');
    expect(waiting).toContain('Cancel');
    expect(waiting).not.toContain('Open Sign-In Page');
  });
});
