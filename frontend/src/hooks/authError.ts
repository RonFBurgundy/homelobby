const AUTH_ERROR_TEXT: Readonly<Record<string, string>> = {
  access_denied: 'Sign-in was cancelled at the identity provider.',
  not_in_group: "Your account isn't in an allowed group. Ask an admin for access.",
  no_account: 'No account matches this sign-in. Ask an admin for access.',
  invalid_session: 'That sign-in link expired or was already used. Please try again.',
  invalid_token: 'The identity provider response could not be verified. Please try again.',
  token_exchange_failed: 'The identity provider refused the sign-in. Please try again.',
  provider_error: 'The identity provider could not be reached. Please try again.',
};

/** Friendly text for the `auth_error` code the sign-in callback leaves in the URL. */
export function describeAuthError(code: string): string {
  return AUTH_ERROR_TEXT[code] ?? 'Sign-in failed. Please try again.';
}

const AUTH_ERROR_PARAM = 'auth_error';

/** Reads and removes the `auth_error` code a sign-in callback leaves in the URL. */
export function takeAuthErrorParam(): string | null {
  if (typeof window === 'undefined' || typeof window.location?.href !== 'string') {
    return null;
  }
  const url = new URL(window.location.href);
  const code = url.searchParams.get(AUTH_ERROR_PARAM);
  if (code === null) {
    return null;
  }
  url.searchParams.delete(AUTH_ERROR_PARAM);
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  return /^[a-z_]{1,40}$/.test(code) ? code : 'unknown';
}

const MFA_PARAM = 'mfa';

/** Reads and removes the `mfa=1` marker an identity-provider callback leaves when a code is still owed. */
export function takeMfaParam(): boolean {
  if (typeof window === 'undefined' || typeof window.location?.href !== 'string') {
    return false;
  }
  const url = new URL(window.location.href);
  if (url.searchParams.get(MFA_PARAM) !== '1') {
    return false;
  }
  url.searchParams.delete(MFA_PARAM);
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  return true;
}
