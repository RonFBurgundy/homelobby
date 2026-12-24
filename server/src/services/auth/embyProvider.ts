import type { IdentitySignInPolicy } from '../../db/index.js';
import { embyExternalId, type EmbyClient } from '../../providers/emby.js';
import type { AuthCredentialsResult, AuthProviderAdapter } from './types.js';

export const EMBY_PROVIDER_ID = 'emby';
export const EMBY_DENIED_REASON = 'This Emby account is disabled';
export const EMBY_INVALID_REASON = 'Invalid Emby credentials';
/**
 * Shown to the person signing in. Emby answers a wrong password and a missing local password
 * (Emby Connect-only accounts) identically, so the hint accompanies every refusal and reveals nothing about the account.
 */
export const EMBY_INVALID_MESSAGE =
  'Invalid username or password. Accounts that sign in to Emby with Emby Connect need a local Emby password to sign in here.';

/** Emby itself decides who may sign in; it has no verified email to link on. */
const EMBY_POLICY: IdentitySignInPolicy = { matchByVerifiedEmail: false, autoRegister: true };

export interface EmbyAuthLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export function createEmbyAuthProvider(client: EmbyClient, logger?: EmbyAuthLogger): AuthProviderAdapter {
  return {
    id: EMBY_PROVIDER_ID,
    label: 'Emby',
    kind: 'credentials',
    isConfigured: () => client.isConfigured(),
    canGrantAdmin: () => client.isConfigured(),
    signInPolicy: () => EMBY_POLICY,
    async verifyCredentials({ username, password }): Promise<AuthCredentialsResult> {
      const result = await client.authenticateByName(username, password);
      if (result.status === 'invalid') {
        return { status: 'denied', reason: EMBY_INVALID_REASON, message: EMBY_INVALID_MESSAGE };
      }
      const { session } = result;
      // HomeLobby keeps its own session, so the Emby token is revoked right away.
      const loggedOut = await client.logoutSession(session.accessToken, username);
      if (!loggedOut) {
        logger?.warn({ provider: EMBY_PROVIDER_ID }, 'Emby session left active after sign-in');
      }
      if (session.user.isDisabled) {
        return { status: 'denied', reason: EMBY_DENIED_REASON };
      }
      return {
        status: 'ok',
        identity: {
          provider: EMBY_PROVIDER_ID,
          externalId: embyExternalId(session.serverId, session.user.id),
          username: session.user.name,
          email: null,
          emailVerified: false,
          thumb: null,
          role: session.user.isAdministrator ? 'admin' : 'user',
        },
      };
    },
  };
}
