import type { AdminOidcConfig, OidcConfigField, UpdateOidcConfig } from '@homelobby/shared';

/** Editable copy of the OIDC settings. Group lists are comma separated while typing. */
export interface OidcDraft {
  readonly enabled: boolean;
  readonly label: string;
  readonly issuer: string;
  readonly clientId: string;
  /** Write-only: empty means "keep the stored secret". */
  readonly clientSecret: string;
  readonly groupsClaim: string;
  readonly allowedGroups: string;
  readonly adminGroups: string;
  readonly autoRegister: boolean;
  readonly matchByVerifiedEmail: boolean;
  readonly trustProviderEmails: boolean;
  readonly mfaAcrValues: string;
}

export function splitGroups(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function draftFromConfig(config: AdminOidcConfig): OidcDraft {
  return {
    enabled: config.enabled,
    label: config.label,
    issuer: config.issuer,
    clientId: config.clientId,
    clientSecret: '',
    groupsClaim: config.groupsClaim,
    allowedGroups: config.allowedGroups.join(', '),
    adminGroups: config.adminGroups.join(', '),
    autoRegister: config.autoRegister,
    matchByVerifiedEmail: config.matchByVerifiedEmail,
    trustProviderEmails: config.trustProviderEmails,
    mfaAcrValues: config.mfaAcrValues.join(', '),
  };
}

/** Only fields that changed and are not pinned by the environment; a blank secret is never sent. */
export function buildOidcPatch(draft: OidcDraft, config: AdminOidcConfig): UpdateOidcConfig {
  const locked = new Set<OidcConfigField>(config.envLocked);
  const base = draftFromConfig(config);
  const patch: Record<string, unknown> = {};
  const set = (field: OidcConfigField | null, key: keyof OidcDraft, value: unknown): void => {
    if (field !== null && locked.has(field)) return;
    if (draft[key] !== base[key]) patch[key] = value;
  };
  set('enabled', 'enabled', draft.enabled);
  set('label', 'label', draft.label.trim());
  set('issuer', 'issuer', draft.issuer.trim());
  set('clientId', 'clientId', draft.clientId.trim());
  set('groupsClaim', 'groupsClaim', draft.groupsClaim.trim());
  set('allowedGroups', 'allowedGroups', splitGroups(draft.allowedGroups));
  set('adminGroups', 'adminGroups', splitGroups(draft.adminGroups));
  set(null, 'autoRegister', draft.autoRegister);
  set(null, 'matchByVerifiedEmail', draft.matchByVerifiedEmail);
  set(null, 'trustProviderEmails', draft.trustProviderEmails);
  set(null, 'mfaAcrValues', splitGroups(draft.mfaAcrValues));
  if (draft.clientSecret.length > 0 && !locked.has('clientSecret')) {
    patch.clientSecret = draft.clientSecret;
  }
  return patch as UpdateOidcConfig;
}
