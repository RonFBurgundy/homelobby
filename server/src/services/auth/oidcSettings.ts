import type Database from 'better-sqlite3';
import { z } from 'zod';
import type {
  AdminOidcConfig,
  OidcConfigField,
  UpdateOidcConfig,
} from '@homelobby/shared';
import { openSecret, sealSecret } from '../../security/secretBox.js';
import { validateServiceUrl } from '../../security/ssrf.js';

export const OIDC_PROVIDER_ID = 'oidc';
const SECRET_PURPOSE = 'auth-provider:oidc';
const DEFAULT_LABEL = 'Single sign-on';
const DEFAULT_GROUPS_CLAIM = 'groups';

/** The settings a sign-in needs, with environment overrides already applied. */
export interface OidcEffectiveConfig {
  readonly enabled: boolean;
  readonly label: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly groupsClaim: string;
  readonly allowedGroups: readonly string[];
  readonly adminGroups: readonly string[];
  readonly autoRegister: boolean;
  readonly matchByVerifiedEmail: boolean;
  readonly trustProviderEmails: boolean;
  /** `acr` values the identity provider uses to say a second factor happened (besides `amr`). */
  readonly mfaAcrValues: readonly string[];
  readonly envLocked: readonly OidcConfigField[];
}

const StoredConfigSchema = z
  .object({
    label: z.string().optional(),
    issuer: z.string().optional(),
    clientId: z.string().optional(),
    groupsClaim: z.string().optional(),
    allowedGroups: z.array(z.string()).optional(),
    adminGroups: z.array(z.string()).optional(),
    autoRegister: z.boolean().optional(),
    matchByVerifiedEmail: z.boolean().optional(),
    trustProviderEmails: z.boolean().optional(),
    mfaAcrValues: z.array(z.string()).optional(),
  })
  .passthrough();
type StoredConfig = z.infer<typeof StoredConfigSchema>;

interface SettingsRow {
  readonly enabled: number;
  readonly config: string;
  readonly secret: string | null;
}

export class OidcSettingsError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409,
  ) {
    super(message);
    this.name = 'OidcSettingsError';
  }
}

export interface OidcSettingsStore {
  effective(): OidcEffectiveConfig;
  /** Enabled and complete: the adapter is offered on the login page. */
  isConfigured(): boolean;
  adminView(redirectUri: string): AdminOidcConfig;
  /** Validates and saves a partial update; throws OidcSettingsError for refusals. */
  update(patch: UpdateOidcConfig): void;
  /** Logs a warning when sign-in is enabled with auto-register on and no allowed groups. */
  warnIfOpenRegistration(): void;
}

export const OIDC_OPEN_REGISTRATION_WARNING =
  'OIDC auto-register is on with no allowed groups: anyone who can sign in to the identity provider gets an account';

/** https required; plain http only for loopback hosts (local development and tests). */
export function validateOidcIssuer(raw: string): string | null {
  const checked = validateServiceUrl(raw);
  if (!checked.ok || !checked.url) {
    return checked.reason ?? 'Invalid issuer URL';
  }
  const url = checked.url;
  const host = url.hostname.toLowerCase();
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  if (url.protocol !== 'https:' && !loopback) {
    return 'Issuer must use https';
  }
  if (url.search !== '' || url.hash !== '') {
    return 'Issuer must not contain a query string or fragment';
  }
  return null;
}

function splitList(raw: string): string[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function createOidcSettingsStore(options: {
  readonly db: Database.Database;
  readonly sessionSecret: string;
  readonly readEnv: (name: string) => string;
  readonly logger: { warn: (obj: Record<string, unknown>, msg: string) => void };
  readonly now?: () => Date;
}): OidcSettingsStore {
  const { db, sessionSecret, readEnv, logger } = options;
  const now = options.now ?? ((): Date => new Date());

  function readRow(): { enabled: boolean; config: StoredConfig; secret: string } {
    const row = db
      .prepare<[string], SettingsRow>(
        'SELECT enabled, config, secret FROM auth_provider_settings WHERE provider_id = ?',
      )
      .get(OIDC_PROVIDER_ID);
    if (!row) {
      return { enabled: false, config: {}, secret: '' };
    }
    let config: StoredConfig = {};
    try {
      config = StoredConfigSchema.parse(JSON.parse(row.config));
    } catch (error) {
      logger.warn(
        { err: error instanceof Error ? error.message : 'Unknown error' },
        'Stored OIDC settings are unreadable and were ignored',
      );
    }
    let secret = '';
    if (row.secret) {
      const opened = openSecret(row.secret, sessionSecret, SECRET_PURPOSE);
      if (opened === null) {
        logger.warn(
          {},
          'Stored OIDC client secret cannot be decrypted (SESSION_SECRET changed?); save it again',
        );
      } else {
        secret = opened;
      }
    }
    return { enabled: row.enabled === 1, config, secret };
  }

  function effective(): OidcEffectiveConfig {
    const stored = readRow();
    const locked: OidcConfigField[] = [];
    const pick = (field: OidcConfigField, envName: string, fallback: string): string => {
      const fromEnv = readEnv(envName);
      if (fromEnv.length > 0) {
        locked.push(field);
        return fromEnv;
      }
      return fallback;
    };
    const pickList = (
      field: OidcConfigField,
      envName: string,
      fallback: readonly string[],
    ): readonly string[] => {
      const fromEnv = splitList(readEnv(envName));
      if (fromEnv.length > 0) {
        locked.push(field);
        return fromEnv;
      }
      return fallback;
    };

    const issuer = pick('issuer', 'OIDC_ISSUER', stored.config.issuer ?? '');
    const clientId = pick('clientId', 'OIDC_CLIENT_ID', stored.config.clientId ?? '');
    const clientSecret = pick('clientSecret', 'OIDC_CLIENT_SECRET', stored.secret);
    const label = pick('label', 'OIDC_LABEL', stored.config.label ?? DEFAULT_LABEL);
    const groupsClaim = pick(
      'groupsClaim',
      'OIDC_GROUPS_CLAIM',
      stored.config.groupsClaim ?? DEFAULT_GROUPS_CLAIM,
    );
    const allowedGroups = pickList('allowedGroups', 'OIDC_ALLOWED_GROUPS', stored.config.allowedGroups ?? []);
    const adminGroups = pickList('adminGroups', 'OIDC_ADMIN_GROUPS', stored.config.adminGroups ?? []);

    // A complete environment definition switches the provider on; the UI cannot turn it off.
    const envComplete =
      readEnv('OIDC_ISSUER').length > 0 &&
      readEnv('OIDC_CLIENT_ID').length > 0 &&
      readEnv('OIDC_CLIENT_SECRET').length > 0;
    if (envComplete) {
      locked.push('enabled');
    }

    return {
      enabled: envComplete || stored.enabled,
      label,
      issuer,
      clientId,
      clientSecret,
      groupsClaim,
      allowedGroups,
      adminGroups,
      autoRegister: stored.config.autoRegister ?? true,
      matchByVerifiedEmail: stored.config.matchByVerifiedEmail ?? true,
      trustProviderEmails: stored.config.trustProviderEmails ?? false,
      mfaAcrValues: stored.config.mfaAcrValues ?? [],
      envLocked: locked,
    };
  }

  const warnIfOpenRegistration = (): void => {
    const cfg = effective();
    if (cfg.enabled && cfg.autoRegister && cfg.allowedGroups.length === 0) {
      logger.warn({ provider: OIDC_PROVIDER_ID }, OIDC_OPEN_REGISTRATION_WARNING);
    }
  };

  const complete = (cfg: OidcEffectiveConfig): boolean =>
    cfg.issuer.length > 0 && cfg.clientId.length > 0 && cfg.clientSecret.length > 0;

  return {
    effective,
    warnIfOpenRegistration,
    isConfigured() {
      const cfg = effective();
      return cfg.enabled && complete(cfg);
    },
    adminView(redirectUri) {
      const cfg = effective();
      return {
        enabled: cfg.enabled,
        label: cfg.label,
        issuer: cfg.issuer,
        clientId: cfg.clientId,
        secretSet: cfg.clientSecret.length > 0,
        groupsClaim: cfg.groupsClaim,
        allowedGroups: [...cfg.allowedGroups],
        adminGroups: [...cfg.adminGroups],
        autoRegister: cfg.autoRegister,
        matchByVerifiedEmail: cfg.matchByVerifiedEmail,
        trustProviderEmails: cfg.trustProviderEmails,
        mfaAcrValues: [...cfg.mfaAcrValues],
        redirectUri,
        envLocked: [...cfg.envLocked],
        configured: cfg.enabled && complete(cfg),
      };
    },
    update(patch) {
      const current = effective();
      const lockedHits = (Object.keys(patch) as (keyof UpdateOidcConfig)[]).filter((key) =>
        (current.envLocked as readonly string[]).includes(key),
      );
      if (lockedHits.length > 0) {
        throw new OidcSettingsError(
          `Set by environment and read-only: ${lockedHits.join(', ')}`,
          400,
        );
      }
      if (patch.issuer !== undefined && patch.issuer.length > 0) {
        const problem = validateOidcIssuer(patch.issuer);
        if (problem) {
          throw new OidcSettingsError(`Invalid issuer: ${problem}`, 400);
        }
      }

      const stored = readRow();
      const nextConfig: StoredConfig = {
        ...stored.config,
        ...(patch.label !== undefined ? { label: patch.label } : {}),
        ...(patch.issuer !== undefined ? { issuer: patch.issuer } : {}),
        ...(patch.clientId !== undefined ? { clientId: patch.clientId } : {}),
        ...(patch.groupsClaim !== undefined ? { groupsClaim: patch.groupsClaim } : {}),
        ...(patch.allowedGroups !== undefined ? { allowedGroups: patch.allowedGroups } : {}),
        ...(patch.adminGroups !== undefined ? { adminGroups: patch.adminGroups } : {}),
        ...(patch.autoRegister !== undefined ? { autoRegister: patch.autoRegister } : {}),
        ...(patch.matchByVerifiedEmail !== undefined
          ? { matchByVerifiedEmail: patch.matchByVerifiedEmail }
          : {}),
        ...(patch.trustProviderEmails !== undefined
          ? { trustProviderEmails: patch.trustProviderEmails }
          : {}),
        ...(patch.mfaAcrValues !== undefined ? { mfaAcrValues: patch.mfaAcrValues } : {}),
      };
      const nextEnabled = patch.enabled ?? stored.enabled;
      const nextSecret = patch.clientSecret ?? stored.secret;

      const issuerAfter = readEnv('OIDC_ISSUER') || nextConfig.issuer || '';
      const clientAfter = readEnv('OIDC_CLIENT_ID') || nextConfig.clientId || '';
      const secretAfter = readEnv('OIDC_CLIENT_SECRET') || nextSecret;
      if (nextEnabled && (!issuerAfter || !clientAfter || !secretAfter)) {
        throw new OidcSettingsError(
          'Issuer, client ID and client secret are required before sign-in can be enabled',
          400,
        );
      }

      db.prepare<[string, number, string, string | null, string]>(
        `INSERT INTO auth_provider_settings (provider_id, enabled, config, secret, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET
           enabled = excluded.enabled, config = excluded.config,
           secret = excluded.secret, updated_at = excluded.updated_at`,
      ).run(
        OIDC_PROVIDER_ID,
        nextEnabled ? 1 : 0,
        JSON.stringify(nextConfig),
        nextSecret.length > 0 ? sealSecret(nextSecret, sessionSecret, SECRET_PURPOSE) : null,
        now().toISOString(),
      );
      warnIfOpenRegistration();
    },
  };
}

/** The exact redirect URI to register at the identity provider. */
export function oidcRedirectUri(appOrigin: string): string {
  return new URL(`/api/auth/${OIDC_PROVIDER_ID}/callback`, appOrigin).toString();
}
