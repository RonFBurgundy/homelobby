import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminOidcConfig } from '@homelobby/shared';
import { fetchOidcConfig, testOidcDiscovery, updateOidcConfig } from '../../services/authProvidersApi';
import { describeAuthError } from '../../hooks/authError';
import { OidcForm } from '../../settings/SignInSection';
import {
  buildOidcPatch,
  draftFromConfig,
  splitGroups,
} from '../../settings/signInForm';

const CONFIG: AdminOidcConfig = {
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function render(config: AdminOidcConfig = CONFIG, over: Partial<React.ComponentProps<typeof OidcForm>> = {}): string {
  return renderToStaticMarkup(
    <OidcForm
      config={config}
      draft={draftFromConfig(config)}
      busy={false}
      canSave
      changed={false}
      copied={false}
      testResult={null}
      onChange={() => undefined}
      onSave={() => undefined}
      onTest={() => undefined}
      onCopy={() => undefined}
      {...over}
    />,
  );
}

describe('OidcForm', () => {
  it('renders every field, the redirect URI and the write-only secret input', () => {
    const html = render();
    for (const id of [
      'signin-oidc-label',
      'signin-oidc-issuer',
      'signin-oidc-client-id',
      'signin-oidc-client-secret',
      'signin-oidc-groups-claim',
      'signin-oidc-allowed-groups',
      'signin-oidc-admin-groups',
    ]) {
      expect(html).toContain(`for="${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('https://hl.example.com/api/auth/oidc/callback');
    expect(html).toContain('Test discovery');
    // Secret field: password type, empty value, "set" hint, never the secret itself.
    expect(html).toMatch(/<input[^>]*id="signin-oidc-client-secret"[^>]*type="password"[^>]*value=""/);
    expect(html).toContain('Set. The stored value is never shown.');
    expect(html).toContain('A secret is set. Type to replace it.');
  });

  it('warns inline when auto-register is on with no allowed groups', () => {
    const open = render({ ...CONFIG, allowedGroups: [] });
    expect(open).toContain('OIDC auto-register is on with no allowed groups: anyone who can sign in to the identity provider gets an account');
    expect(render()).not.toContain('signin-oidc-open-registration');
    expect(render({ ...CONFIG, allowedGroups: [], autoRegister: false })).not.toContain('signin-oidc-open-registration');
  });

  it('shows "not set" when there is no secret and locks env-pinned fields read-only', () => {
    const html = render({ ...CONFIG, secretSet: false, envLocked: ['issuer', 'clientSecret'] });
    expect(html).toContain('Paste the client secret');
    expect(html.match(/Set by environment \(read-only\)\./g)).toHaveLength(2);
    expect(html).toMatch(/<input[^>]*id="signin-oidc-issuer"[^>]*readonly=""/i);
  });

  it('disables Save until something changes and disables inputs while busy', () => {
    expect(render()).toMatch(/<button[^>]*disabled=""[^>]*>(?:<[^>]+>)*<span>Save/);
    const html = render(CONFIG, { busy: true, changed: true });
    expect(html).toMatch(/<input[^>]*id="signin-oidc-label"[^>]*disabled=""/);
  });

  it('renders a failed and a successful discovery test below the action buttons', () => {
    expect(render(CONFIG, { testResult: { ok: false, error: 'discovery failed' } })).toContain('discovery failed');
    const ok = render(CONFIG, {
      testResult: {
        ok: true,
        issuer: CONFIG.issuer,
        authorizationEndpoint: 'https://auth.example.com/a',
        tokenEndpoint: 'https://auth.example.com/t',
        jwksUri: 'https://auth.example.com/j',
        userinfoEndpoint: null,
        endSessionEndpoint: null,
        pkceS256: true,
        tokenAuthMethods: ['client_secret_basic'],
      },
    });
    expect(ok).toContain('PKCE S256: supported');
    expect(ok).toContain('Sign-out endpoint: none');
    expect(ok.indexOf('Test discovery')).toBeLessThan(ok.indexOf('PKCE S256: supported'));
    expect(ok).toContain('uppercase tracking-wider');
  });
});

describe('sign-in form state', () => {
  it('sends only changed fields and never a blank secret', () => {
    const draft = { ...draftFromConfig(CONFIG), label: 'Pocket ID', allowedGroups: 'family, kids' };
    expect(buildOidcPatch(draft, CONFIG)).toEqual({ label: 'Pocket ID', allowedGroups: ['family', 'kids'] });
    expect(buildOidcPatch(draftFromConfig(CONFIG), CONFIG)).toEqual({});
  });

  it('includes a typed secret and skips environment-locked fields', () => {
    const locked: AdminOidcConfig = { ...CONFIG, envLocked: ['issuer', 'clientSecret'] };
    const draft = { ...draftFromConfig(locked), issuer: 'https://x.example.com', clientSecret: 'typed', clientId: 'new' };
    expect(buildOidcPatch(draft, locked)).toEqual({ clientId: 'new' });
    expect(buildOidcPatch({ ...draftFromConfig(CONFIG), clientSecret: 'typed' }, CONFIG)).toEqual({
      clientSecret: 'typed',
    });
  });

  it('parses group lists and maps callback error codes to friendly text', () => {
    expect(splitGroups(' a, ,b ,')).toEqual(['a', 'b']);
    expect(describeAuthError('not_in_group')).toContain("isn't in an allowed group");
    expect(describeAuthError('who_knows')).toBe('Sign-in failed. Please try again.');
  });
});

describe('sign-in API client', () => {
  it('fetches config, sends the CSRF header on save and test, and parses the reply', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      if (String(url).endsWith('/test')) {
        return jsonResponse({ ok: false, error: 'nope' });
      }
      return jsonResponse(CONFIG);
    }) as unknown as typeof fetch;

    expect((await fetchOidcConfig(fetchImpl)).secretSet).toBe(true);
    await updateOidcConfig({ label: 'X' }, 'csrf-1', fetchImpl);
    expect(await testOidcDiscovery('csrf-1', 'https://i.example.com', fetchImpl)).toEqual({ ok: false, error: 'nope' });
    expect(calls[1]?.init.method).toBe('PUT');
    expect((calls[1]?.init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
    expect(calls[1]?.init.body).toBe(JSON.stringify({ label: 'X' }));
    expect(calls[2]?.init.body).toBe(JSON.stringify({ issuer: 'https://i.example.com' }));
  });
});
