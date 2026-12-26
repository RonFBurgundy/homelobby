import { describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../db/index.js';
import { createOidcSettingsStore, OIDC_OPEN_REGISTRATION_WARNING } from '../services/auth/index.js';

function makeStore(env: Record<string, string> = {}) {
  const warn = vi.fn();
  const store = createOidcSettingsStore({
    db: openDatabase(':memory:'),
    sessionSecret: 'test-session-secret-0123456789abcdef',
    readEnv: (name) => env[name] ?? '',
    logger: { warn },
  });
  return { store, warn };
}

const COMPLETE = {
  issuer: 'https://idp.example.com/',
  clientId: 'client',
  clientSecret: 'client-secret-value',
  enabled: true,
} as const;

const openWarnings = (warn: ReturnType<typeof vi.fn>): number =>
  warn.mock.calls.filter((call) => call[1] === OIDC_OPEN_REGISTRATION_WARNING).length;

describe('OIDC open registration warning', () => {
  it('uses the documented wording', () => {
    expect(OIDC_OPEN_REGISTRATION_WARNING).toBe(
      'OIDC auto-register is on with no allowed groups: anyone who can sign in to the identity provider gets an account',
    );
  });

  it('warns once on save when enabled with auto-register and no allowed groups', () => {
    const { store, warn } = makeStore();
    store.update(COMPLETE);
    expect(openWarnings(warn)).toBe(1);
  });

  it('does not warn when allowed groups are set, auto-register is off, or OIDC is disabled', () => {
    const grouped = makeStore();
    grouped.store.update({ ...COMPLETE, allowedGroups: ['family'] });
    expect(openWarnings(grouped.warn)).toBe(0);

    const closed = makeStore();
    closed.store.update({ ...COMPLETE, autoRegister: false });
    expect(openWarnings(closed.warn)).toBe(0);

    const off = makeStore();
    off.store.update({ ...COMPLETE, enabled: false });
    expect(openWarnings(off.warn)).toBe(0);
  });

  it('warns at startup when the stored settings are open, and not when nothing is configured', () => {
    const { store, warn } = makeStore();
    store.warnIfOpenRegistration();
    expect(openWarnings(warn)).toBe(0);
    store.update(COMPLETE);
    warn.mockClear();
    store.warnIfOpenRegistration();
    expect(openWarnings(warn)).toBe(1);
  });
});
