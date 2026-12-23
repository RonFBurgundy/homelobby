import { z } from 'zod';

/** Fields of the OIDC sign-in settings that environment variables can pin. */
export const OidcConfigFieldSchema = z.enum([
  'enabled',
  'label',
  'issuer',
  'clientId',
  'clientSecret',
  'groupsClaim',
  'allowedGroups',
  'adminGroups',
]);
export type OidcConfigField = z.infer<typeof OidcConfigFieldSchema>;

const GroupListSchema = z.array(z.string().trim().min(1).max(200)).max(50);

/** What the admin UI reads. The client secret is never included, only whether one is set. */
export const AdminOidcConfigSchema = z.object({
  enabled: z.boolean(),
  label: z.string().min(1),
  issuer: z.string(),
  clientId: z.string(),
  secretSet: z.boolean(),
  groupsClaim: z.string().min(1),
  allowedGroups: GroupListSchema,
  adminGroups: GroupListSchema,
  autoRegister: z.boolean(),
  matchByVerifiedEmail: z.boolean(),
  trustProviderEmails: z.boolean(),
  /** `acr` values that count as the provider having done a second factor (in addition to `amr`). */
  mfaAcrValues: GroupListSchema,
  /** The exact redirect URI to register at the identity provider. */
  redirectUri: z.string(),
  /** Fields currently pinned by environment variables (read-only in the UI). */
  envLocked: z.array(OidcConfigFieldSchema),
  /** True when the provider is complete enough to offer on the login page. */
  configured: z.boolean(),
});
export type AdminOidcConfig = z.infer<typeof AdminOidcConfigSchema>;

/** Partial update. `clientSecret` is write-only: omit to keep the stored one. */
export const UpdateOidcConfigSchema = z
  .object({
    enabled: z.boolean(),
    label: z.string().trim().min(1).max(40),
    issuer: z.string().trim().max(500),
    clientId: z.string().trim().max(300),
    clientSecret: z.string().min(1).max(1000),
    groupsClaim: z.string().trim().min(1).max(100),
    allowedGroups: GroupListSchema,
    adminGroups: GroupListSchema,
    autoRegister: z.boolean(),
    matchByVerifiedEmail: z.boolean(),
    trustProviderEmails: z.boolean(),
    mfaAcrValues: GroupListSchema,
  })
  .partial()
  .strict();
export type UpdateOidcConfig = z.infer<typeof UpdateOidcConfigSchema>;

export const OidcDiscoveryTestRequestSchema = z
  .object({ issuer: z.string().trim().max(500).optional() })
  .strict();
export type OidcDiscoveryTestRequest = z.infer<typeof OidcDiscoveryTestRequestSchema>;

export const OidcDiscoveryTestResponseSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    issuer: z.string(),
    authorizationEndpoint: z.string(),
    tokenEndpoint: z.string(),
    jwksUri: z.string(),
    userinfoEndpoint: z.string().nullable(),
    endSessionEndpoint: z.string().nullable(),
    pkceS256: z.boolean(),
    tokenAuthMethods: z.array(z.string()),
  }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type OidcDiscoveryTestResponse = z.infer<typeof OidcDiscoveryTestResponseSchema>;
