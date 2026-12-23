import type { IdentitySignInPolicy } from '../../db/index.js';
import { jellyfinExternalId, type JellyfinClient } from '../../providers/jellyfin.js';
import type { AuthProviderAdapter } from './types.js';

export const JELLYFIN_PROVIDER_ID = 'jellyfin';
export const JELLYFIN_DENIED_REASON = 'This Jellyfin account is disabled';
export const JELLYFIN_INVALID_REASON = 'Invalid Jellyfin credentials';

/** Jellyfin itself decides who may sign in; it has no verified email to link on. */
const JELLYFIN_POLICY: IdentitySignInPolicy = { matchByVerifiedEmail: false, autoRegister: true };

export interface JellyfinAuthLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export function createJellyfinAuthProvider(
  client: JellyfinClient,
  logger?: JellyfinAuthLogger,
): AuthProviderAdapter {
  return {
    id: JELLYFIN_PROVIDER_ID,
    label: 'Jellyfin',
    kind: 'credentials',
    isConfigured: () => client.isConfigured(),
    signInPolicy: () => JELLYFIN_POLICY,
    async verifyCredentials({ username, password }) {
      const result = await client.authenticateByName(username, password);
      if (result.status === 'invalid') {
        return { status: 'denied', reason: JELLYFIN_INVALID_REASON };
      }
      const { session } = result;
      // Home Lobby keeps its own session; the Jellyfin token is revoked right away and dropped.
      const loggedOut = await client.logoutSession(session.accessToken, username);
      if (!loggedOut) {
        logger?.warn({ provider: JELLYFIN_PROVIDER_ID }, 'Jellyfin session left active after sign-in');
      }
      if (session.user.isDisabled) {
        return { status: 'denied', reason: JELLYFIN_DENIED_REASON };
      }
      return {
        status: 'ok',
        identity: {
          provider: JELLYFIN_PROVIDER_ID,
          externalId: jellyfinExternalId(session.serverId, session.user.id),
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
