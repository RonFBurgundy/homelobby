import { randomUUID } from 'node:crypto';
import type { IdentitySignInPolicy } from '../../db/index.js';
import type { JellyfinClient } from '../../providers/jellyfin.js';
import { jellyfinIdentityFromSession, type JellyfinAuthLogger } from './jellyfinProvider.js';
import type { AuthProviderAdapter } from './types.js';

export const JELLYFIN_QUICK_CONNECT_PROVIDER_ID = 'jellyfin-quickconnect';
export const JELLYFIN_QUICK_CONNECT_EXPIRED_REASON = 'This Quick Connect code expired. Start again.';
export const JELLYFIN_QUICK_CONNECT_INVALID_REASON = 'Jellyfin rejected this Quick Connect sign-in';

/** Jellyfin keeps a Quick Connect request for five minutes. */
export const JELLYFIN_QUICK_CONNECT_TTL_SECONDS = 300;
const ENABLED_CACHE_MS = 5 * 60 * 1000;
const FAILED_CHECK_CACHE_MS = 60 * 1000;

/** Same account rules as password sign-in: the Jellyfin identity decides, there is no email to link on. */
const POLICY: IdentitySignInPolicy = { matchByVerifiedEmail: false, autoRegister: true };

export interface JellyfinQuickConnectOptions {
  readonly logger?: JellyfinAuthLogger;
  readonly now?: () => number;
}

/** The pending secret carries its start time so expiry needs no extra state: `<startedAtMs>.<jellyfinSecret>`. */
function packSecret(startedAtMs: number, secret: string): string {
  return `${startedAtMs}.${secret}`;
}

function unpackSecret(packed: string): { readonly startedAtMs: number; readonly secret: string } | null {
  const dot = packed.indexOf('.');
  if (dot < 1) {
    return null;
  }
  const startedAtMs = Number(packed.slice(0, dot));
  const secret = packed.slice(dot + 1);
  if (!Number.isSafeInteger(startedAtMs) || secret.length === 0) {
    return null;
  }
  return { startedAtMs, secret };
}

export function createJellyfinQuickConnectProvider(
  client: JellyfinClient,
  options: JellyfinQuickConnectOptions = {},
): AuthProviderAdapter {
  const now = options.now ?? ((): number => Date.now());
  let enabled = false;
  let checkedUntilMs = 0;

  return {
    id: JELLYFIN_QUICK_CONNECT_PROVIDER_ID,
    label: 'Jellyfin Quick Connect',
    kind: 'code',
    // Only offered while Jellyfin itself has Quick Connect switched on (refreshed by `refresh`, cached).
    isConfigured: () => client.isConfigured() && enabled,
    // Jellyfin administrators grant admin whenever Jellyfin is wired, regardless of the Quick Connect toggle.
    canGrantAdmin: () => client.isConfigured(),
    async refresh() {
      if (!client.isConfigured() || now() < checkedUntilMs) {
        return;
      }
      try {
        enabled = await client.quickConnectEnabled();
        checkedUntilMs = now() + ENABLED_CACHE_MS;
      } catch (error) {
        enabled = false;
        checkedUntilMs = now() + FAILED_CHECK_CACHE_MS;
        throw error;
      }
    },
    signInPolicy: () => POLICY,
    async start() {
      const started = await client.initiateQuickConnect();
      return {
        clientRef: randomUUID(),
        secret: packSecret(now(), started.secret),
        publicData: {
          code: started.code,
          expiresInSeconds: JELLYFIN_QUICK_CONNECT_TTL_SECONDS,
          instructions: 'In a signed-in Jellyfin app, open Settings, then Quick Connect, and enter this code.',
        },
      };
    },
    async complete({ secret: packed }) {
      const parsed = unpackSecret(packed);
      if (!parsed || now() - parsed.startedAtMs > JELLYFIN_QUICK_CONNECT_TTL_SECONDS * 1000) {
        return { status: 'denied', reason: JELLYFIN_QUICK_CONNECT_EXPIRED_REASON };
      }
      if (!(await client.connectQuickConnect(parsed.secret))) {
        return { status: 'pending' };
      }
      const result = await client.authenticateWithQuickConnect(parsed.secret);
      if (result.status === 'invalid') {
        return { status: 'denied', reason: JELLYFIN_QUICK_CONNECT_INVALID_REASON };
      }
      const identity = await jellyfinIdentityFromSession(
        client,
        result.session,
        result.session.user.name,
        options.logger,
      );
      return identity;
    },
  };
}
