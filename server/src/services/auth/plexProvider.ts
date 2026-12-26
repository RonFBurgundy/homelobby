import type { IdentitySignInPolicy } from '../../db/index.js';
import { PLEX_INTEGRATION, upsertIdentity } from '../identity/index.js';
import type { PlexAuthClient } from '../plexAuth.js';
import type { PlexUserTokenStore } from '../plexUserTokens/index.js';
import type { AuthProviderAdapter } from './types.js';

export const PLEX_PROVIDER_ID = 'plex';
export const PLEX_DENIED_REASON = 'This Plex account does not have access to this server';

const PLEX_POLICY: IdentitySignInPolicy = { matchByVerifiedEmail: true, autoRegister: true };

export function createPlexAuthProvider(
  plexAuth: PlexAuthClient,
  isConfigured: () => boolean,
  opts?: { readonly tokens?: PlexUserTokenStore },
): AuthProviderAdapter {
  return {
    id: PLEX_PROVIDER_ID,
    label: 'Plex',
    kind: 'redirect',
    // plex.tv account two-factor, which HomeLobby cannot see; only hides the authenticator suggestion.
    accountSecondFactor: true,
    isConfigured,
    canGrantAdmin: isConfigured,
    signInPolicy: () => PLEX_POLICY,
    onSignIn(user, { db, logger }) {
      if (user.plexUserId === null) return;
      upsertIdentity(
        db,
        {
          userId: user.id,
          integration: PLEX_INTEGRATION,
          externalId: user.plexUserId,
          username: user.username,
          email: user.email,
          source: 'signin',
        },
        logger,
      );
      opts?.tokens?.commitPending(db, user);
    },
    async start({ forwardUrl }) {
      const pin = await plexAuth.createPin(forwardUrl ? { forwardUrl } : undefined);
      return {
        clientRef: String(pin.pinId),
        authUrl: pin.authUrl,
        secret: pin.code,
        publicData: { pinId: pin.pinId, code: pin.code },
      };
    },
    async complete({ clientRef, secret }) {
      const pinId = Number(clientRef);
      if (!Number.isSafeInteger(pinId) || pinId <= 0) {
        return { status: 'denied', reason: 'Invalid or expired sign-in session' };
      }
      const { authToken } = await plexAuth.checkPin(pinId, secret);
      if (!authToken) {
        return { status: 'pending' };
      }
      const plexUser = await plexAuth.getPlexUser(authToken);
      const access = await plexAuth.verifyServerAccess(plexUser.plexUserId);
      if (!access.allowed) {
        return { status: 'denied', reason: PLEX_DENIED_REASON };
      }
      opts?.tokens?.stashPending(plexUser.plexUserId, authToken);
      return {
        status: 'ok',
        identity: {
          provider: PLEX_PROVIDER_ID,
          externalId: plexUser.plexUserId,
          username: plexUser.username,
          email: plexUser.email,
          emailVerified: plexUser.email !== null,
          thumb: plexUser.thumb,
          role: access.role,
        },
      };
    },
  };
}
