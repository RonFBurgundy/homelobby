import type Database from 'better-sqlite3';
import { createSecretBox, openSecret, SecretBoxError } from './secretBox.js';

export interface SecretHealthLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface SecretHealthReport {
  /** Which kinds of sealed values exist but cannot be opened with the current SESSION_SECRET. */
  readonly unreadable: readonly ('authenticator' | 'oidc' | 'webhooks' | 'plex_user_tokens')[];
}

const TOTP_PURPOSE = 'totp-secret';
const OIDC_PURPOSE = 'auth-provider:oidc';
const WEBHOOK_PURPOSE = 'user-webhook-url';
const PLEX_USER_TOKEN_PURPOSE = 'plex-user-token';

/**
 * SESSION_SECRET seals authenticator secrets, recovery-code hashes, the stored OIDC client secret,
 * notification webhook URLs, and Plex user tokens.
 * Sample one of each; if one cannot be opened, the key changed since it was written. Logs one warning
 * naming the consequences, and never the values.
 */
export function checkSealedSecrets(
  db: Database.Database,
  sessionSecret: string,
  logger: SecretHealthLogger,
): SecretHealthReport {
  const unreadable: ('authenticator' | 'oidc' | 'webhooks' | 'plex_user_tokens')[] = [];

  const totp = db
    .prepare<[], { readonly secret_enc: string }>('SELECT secret_enc FROM user_totp LIMIT 1')
    .get();
  if (totp) {
    let opened = true;
    try {
      createSecretBox(sessionSecret, TOTP_PURPOSE).open(totp.secret_enc);
    } catch (err) {
      if (!(err instanceof SecretBoxError)) {
        throw err;
      }
      opened = false;
    }
    if (!opened) {
      unreadable.push('authenticator');
    }
  }

  const oidc = db
    .prepare<[string], { readonly secret: string | null }>(
      'SELECT secret FROM auth_provider_settings WHERE provider_id = ?',
    )
    .get('oidc');
  if (oidc?.secret && openSecret(oidc.secret, sessionSecret, OIDC_PURPOSE) === null) {
    unreadable.push('oidc');
  }

  // Sealed rows are anything that is not a legacy plain https URL (those are upgraded lazily on read).
  const webhook = db
    .prepare<[], { readonly url: string }>("SELECT url FROM user_webhooks WHERE url NOT LIKE 'https://%' LIMIT 1")
    .get();
  if (webhook && openSecret(webhook.url, sessionSecret, WEBHOOK_PURPOSE) === null) {
    unreadable.push('webhooks');
  }

  const plexToken = db
    .prepare<[], { readonly sealed_token: string }>('SELECT sealed_token FROM plex_user_tokens LIMIT 1')
    .get();
  if (plexToken) {
    let opened = true;
    try {
      createSecretBox(sessionSecret, PLEX_USER_TOKEN_PURPOSE).open(plexToken.sealed_token);
    } catch (err) {
      if (!(err instanceof SecretBoxError)) {
        throw err;
      }
      opened = false;
    }
    if (!opened) {
      unreadable.push('plex_user_tokens');
    }
  }

  if (unreadable.length > 0) {
    logger.warn(
      { unreadable },
      'SESSION_SECRET no longer matches stored secrets (it was changed or rotated). Authenticator-app enrolments ' +
        'are unusable: admins reset them in Settings > Users and people enrol again. The OpenID Connect client secret ' +
        'must be entered again. Saved notification webhooks cannot be read and must be added again. Saved Plex user tokens ' +
        'cannot be read and affected users must sign in with Plex again. Restore the previous SESSION_SECRET to recover without resetting anything.',
    );
  }
  return { unreadable };
}
