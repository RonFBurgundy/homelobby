import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns';
import { isIP } from 'node:net';
import { createLocalJWKSet, errors as joseErrors, jwtVerify, type JSONWebKeySet } from 'jose';
import { z } from 'zod';
import type { IdentitySignInPolicy } from '../../db/index.js';
import { isPublicIp } from '../../security/publicUrl.js';
import { parseIpv6Groups, validateServiceUrl } from '../../security/ssrf.js';
import { OIDC_PROVIDER_ID, type OidcEffectiveConfig, type OidcSettingsStore } from './oidcSettings.js';
import type { AuthAssurance, AuthIdentity, AuthProviderAdapter } from './types.js';

export { OIDC_PROVIDER_ID };

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_000_000;
const DISCOVERY_TTL_MS = 10 * 60 * 1000;
const JWKS_TTL_MS = 60 * 60 * 1000;
/** Minimum gap between JWKS refetches triggered by an unknown `kid` (limits abuse via junk tokens). */
const JWKS_REFETCH_COOLDOWN_MS = 30 * 1000;
const CLOCK_SKEW_SECONDS = 60;
const SIGNING_ALGORITHMS = [
  'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA',
];

export const OIDC_DENIED_GROUP_REASON = "Your account isn't in an allowed group";
export const OIDC_DENIED_VERIFY_REASON = 'The identity provider response could not be verified';

const DiscoverySchema = z
  .object({
    issuer: z.string().min(1),
    authorization_endpoint: z.string().min(1),
    token_endpoint: z.string().min(1),
    jwks_uri: z.string().min(1),
    userinfo_endpoint: z.string().min(1).optional(),
    end_session_endpoint: z.string().min(1).optional(),
    code_challenge_methods_supported: z.array(z.string()).optional(),
    token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
    scopes_supported: z.array(z.string()).optional(),
  })
  .passthrough();

export interface OidcDiscovery {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
  readonly userinfoEndpoint: string | null;
  readonly endSessionEndpoint: string | null;
  readonly pkceS256: boolean;
  readonly pkceAdvertised: boolean;
  readonly tokenAuthMethods: readonly string[];
  readonly scopesSupported: readonly string[] | null;
}

const TokenResponseSchema = z
  .object({
    id_token: z.string().min(1),
    access_token: z.string().min(1).optional(),
  })
  .passthrough();

const PendingSecretSchema = z.object({
  codeVerifier: z.string().min(43),
  nonce: z.string().min(16),
});

/** Raised for upstream/network problems; surfaces as a 502 / `provider_error`. */
export class OidcUpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OidcUpstreamError';
  }
}

export interface OidcClientOptions {
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  /** Permit literal loopback issuers (`127.0.0.1`, `[::1]`, `localhost`) for tests. Defaults to NODE_ENV === 'test'. */
  readonly allowLoopback?: boolean;
  readonly logger: { warn: (obj: Record<string, unknown>, msg: string) => void };
}

function isLoopbackIp(address: string): boolean {
  const bare = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;
  const version = isIP(bare);
  if (version === 4) {
    return bare.split('.')[0] === '127';
  }
  if (version === 6) {
    const groups = parseIpv6Groups(bare);
    if (!groups) return false;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) {
      return true;
    }
    // IPv4-mapped ::ffff:127.0.0.0/104
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      return ((g6 >> 8) & 0xff) === 127;
    }
  }
  return false;
}

function b64url(buffer: Buffer): string {
  return buffer.toString('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function sameOrigin(a: URL, b: URL): boolean {
  return a.origin === b.origin;
}

export function createOidcClient(options: OidcClientOptions) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? ((): number => Date.now());
  const allowLoopback = options.allowLoopback ?? process.env.NODE_ENV === 'test';
  const discoveryCache = new Map<string, { readonly value: OidcDiscovery; readonly at: number }>();
  const jwksCache = new Map<string, { readonly jwks: JSONWebKeySet; readonly at: number }>();

  async function assertSafeOutboundUrl(rawUrl: string, what: string): Promise<void> {
    const checked = validateServiceUrl(rawUrl);
    if (!checked.ok || !checked.url) {
      throw new OidcUpstreamError(`${what} URL is not allowed`);
    }
    const hostname = checked.url.hostname.toLowerCase().replace(/\.+$/, '');
    const bare = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;

    if (isIP(bare) !== 0) {
      if (allowLoopback && (bare === '127.0.0.1' || bare === '::1')) {
        return;
      }
      if (!isPublicIp(bare)) {
        throw new OidcUpstreamError(`${what} destination address is not allowed`);
      }
      return;
    }

    let resolved: readonly { readonly address: string; readonly family: number }[];
    try {
      resolved = await dns.promises.lookup(bare, { all: true });
    } catch {
      throw new OidcUpstreamError(`${what} host could not be resolved`);
    }
    if (resolved.length === 0) {
      throw new OidcUpstreamError(`${what} host could not be resolved`);
    }
    const isLocalhost = bare === 'localhost';
    for (const entry of resolved) {
      if (allowLoopback && isLocalhost && isLoopbackIp(entry.address)) {
        continue;
      }
      if (!isPublicIp(entry.address)) {
        throw new OidcUpstreamError(`${what} destination address is not allowed`);
      }
    }
  }

  async function fetchJson(url: string, init: RequestInit, what: string): Promise<unknown> {
    await assertSafeOutboundUrl(url, what);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new OidcUpstreamError(
        `${what} request failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
    if (!response.ok) {
      throw new OidcUpstreamError(`${what} returned HTTP ${response.status}`);
    }
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) {
      throw new OidcUpstreamError(`${what} response is too large`);
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new OidcUpstreamError(`${what} did not return JSON`);
    }
  }

  async function discover(issuer: string, force = false): Promise<OidcDiscovery> {
    const cached = discoveryCache.get(issuer);
    if (!force && cached && now() - cached.at < DISCOVERY_TTL_MS) {
      return cached.value;
    }
    const base = issuer.replace(/\/+$/, '');
    const raw = await fetchJson(
      `${base}/.well-known/openid-configuration`,
      { method: 'GET', headers: { accept: 'application/json' } },
      'OIDC discovery',
    );
    const parsed = DiscoverySchema.safeParse(raw);
    if (!parsed.success) {
      throw new OidcUpstreamError('OIDC discovery document is missing required fields');
    }
    const doc = parsed.data;
    // Issuer pinning: the document must name exactly the issuer the admin configured.
    if (doc.issuer !== issuer) {
      throw new OidcUpstreamError('OIDC discovery issuer does not match the configured issuer');
    }
    const issuerUrl = new URL(issuer);
    const checkEndpoint = (value: string, label: string): string => {
      const checked = validateServiceUrl(value);
      if (!checked.ok || !checked.url || !sameOrigin(checked.url, issuerUrl)) {
        throw new OidcUpstreamError(`OIDC ${label} must be on the issuer's origin`);
      }
      return value;
    };
    const methods = doc.code_challenge_methods_supported;
    const value: OidcDiscovery = {
      issuer: doc.issuer,
      authorizationEndpoint: checkEndpoint(doc.authorization_endpoint, 'authorization endpoint'),
      tokenEndpoint: checkEndpoint(doc.token_endpoint, 'token endpoint'),
      jwksUri: checkEndpoint(doc.jwks_uri, 'JWKS URI'),
      userinfoEndpoint: doc.userinfo_endpoint
        ? checkEndpoint(doc.userinfo_endpoint, 'userinfo endpoint')
        : null,
      endSessionEndpoint: doc.end_session_endpoint
        ? checkEndpoint(doc.end_session_endpoint, 'end-session endpoint')
        : null,
      pkceAdvertised: methods !== undefined,
      pkceS256: methods === undefined ? true : methods.includes('S256'),
      tokenAuthMethods: doc.token_endpoint_auth_methods_supported ?? ['client_secret_basic'],
      scopesSupported: doc.scopes_supported ?? null,
    };
    discoveryCache.set(issuer, { value, at: now() });
    return value;
  }

  async function loadJwks(jwksUri: string): Promise<{ jwks: JSONWebKeySet; at: number }> {
    const raw = await fetchJson(jwksUri, { method: 'GET', headers: { accept: 'application/json' } }, 'OIDC JWKS');
    const parsed = z.object({ keys: z.array(z.record(z.string(), z.unknown())) }).safeParse(raw);
    if (!parsed.success) {
      throw new OidcUpstreamError('OIDC JWKS document is malformed');
    }
    const entry = { jwks: parsed.data as unknown as JSONWebKeySet, at: now() };
    jwksCache.set(jwksUri, entry);
    return entry;
  }

  /** Cached key lookup; an unknown `kid` triggers one refetch (rotation), rate limited by a cooldown. */
  async function resolveKey(
    jwksUri: string,
    header: Parameters<ReturnType<typeof createLocalJWKSet>>[0],
    token: Parameters<ReturnType<typeof createLocalJWKSet>>[1],
  ) {
    let entry = jwksCache.get(jwksUri);
    if (!entry || now() - entry.at > JWKS_TTL_MS) {
      entry = await loadJwks(jwksUri);
    }
    try {
      return await createLocalJWKSet(entry.jwks)(header, token);
    } catch (error) {
      if (error instanceof joseErrors.JWKSNoMatchingKey && now() - entry.at >= JWKS_REFETCH_COOLDOWN_MS) {
        const fresh = await loadJwks(jwksUri);
        return createLocalJWKSet(fresh.jwks)(header, token);
      }
      throw error;
    }
  }

  return {
    discover,

    async exchangeCode(
      disco: OidcDiscovery,
      cfg: OidcEffectiveConfig,
      params: { code: string; codeVerifier: string; redirectUri: string },
    ): Promise<z.infer<typeof TokenResponseSchema>> {
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.code,
        redirect_uri: params.redirectUri,
        code_verifier: params.codeVerifier,
      });
      const headers: Record<string, string> = {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      };
      if (disco.tokenAuthMethods.includes('client_secret_basic')) {
        const credentials = `${encodeURIComponent(cfg.clientId)}:${encodeURIComponent(cfg.clientSecret)}`;
        headers.authorization = `Basic ${Buffer.from(credentials, 'utf8').toString('base64')}`;
      } else if (disco.tokenAuthMethods.includes('client_secret_post')) {
        body.set('client_id', cfg.clientId);
        body.set('client_secret', cfg.clientSecret);
      } else {
        throw new OidcUpstreamError('Identity provider supports no client-secret token authentication');
      }
      const raw = await fetchJson(
        disco.tokenEndpoint,
        { method: 'POST', headers, body: body.toString() },
        'OIDC token exchange',
      );
      const parsed = TokenResponseSchema.safeParse(raw);
      if (!parsed.success) {
        throw new OidcUpstreamError('OIDC token response did not include an ID token');
      }
      return parsed.data;
    },

    /** Signature, `iss`, `aud`, `exp`/`nbf` (via jose), `iat`, `azp` and `nonce` checks. Throws on any failure. */
    async verifyIdToken(
      idToken: string,
      disco: OidcDiscovery,
      cfg: OidcEffectiveConfig,
      expectedNonce: string,
    ): Promise<Record<string, unknown>> {
      const { payload } = await jwtVerify(
        idToken,
        (header, token) => resolveKey(disco.jwksUri, header, token),
        {
          issuer: cfg.issuer,
          audience: cfg.clientId,
          algorithms: SIGNING_ALGORITHMS,
          clockTolerance: CLOCK_SKEW_SECONDS,
          currentDate: new Date(now()),
          requiredClaims: ['sub', 'exp', 'iat'],
        },
      );
      const nowSeconds = Math.floor(now() / 1000);
      if (typeof payload.iat !== 'number' || payload.iat > nowSeconds + CLOCK_SKEW_SECONDS) {
        throw new Error('ID token iat is in the future');
      }
      if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== cfg.clientId) {
        throw new Error('ID token azp does not match the client');
      }
      if (typeof payload.nonce !== 'string' || !safeEqual(payload.nonce, expectedNonce)) {
        throw new Error('ID token nonce mismatch');
      }
      if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
        throw new Error('ID token has no subject');
      }
      return { ...payload };
    },

    async fetchUserInfo(
      disco: OidcDiscovery,
      accessToken: string,
      expectedSub: string,
    ): Promise<Record<string, unknown>> {
      if (!disco.userinfoEndpoint) {
        return {};
      }
      try {
        const raw = await fetchJson(
          disco.userinfoEndpoint,
          { method: 'GET', headers: { accept: 'application/json', authorization: `Bearer ${accessToken}` } },
          'OIDC userinfo',
        );
        const parsed = z.record(z.string(), z.unknown()).safeParse(raw);
        if (!parsed.success || parsed.data.sub !== expectedSub) {
          options.logger.warn({}, 'OIDC userinfo response ignored (malformed or subject mismatch)');
          return {};
        }
        return parsed.data;
      } catch (error) {
        options.logger.warn(
          { err: error instanceof Error ? error.message : 'Unknown error' },
          'OIDC userinfo request failed; continuing with ID token claims',
        );
        return {};
      }
    },
  };
}

export type OidcClient = ReturnType<typeof createOidcClient>;

function claimString(claims: Record<string, unknown>, key: string, max = 300): string | null {
  const value = claims[key];
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}

/** Groups as an array of strings, a single string, or a nested path such as `realm_access.roles`. */
export function extractGroups(claims: Record<string, unknown>, path: string): string[] {
  let value: unknown = claims[path];
  if (value === undefined && path.includes('.')) {
    value = path.split('.').reduce<unknown>((node, part) => {
      return typeof node === 'object' && node !== null && !Array.isArray(node)
        ? (node as Record<string, unknown>)[part]
        : undefined;
    }, claims);
  }
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
  return typeof value === 'string' && value.length > 0 ? [value] : [];
}

const normalizeGroup = (group: string): string => group.replace(/^\/+/, '').toLowerCase();

function matchesAny(userGroups: readonly string[], wanted: readonly string[]): boolean {
  const have = new Set(userGroups.map(normalizeGroup));
  return wanted.some((group) => have.has(normalizeGroup(group)));
}

/** `<first 12 hex of sha256(issuer)>:<sub>`: a different IdP can never reuse an existing subject. */
export function oidcExternalId(issuer: string, sub: string): string {
  return `${createHash('sha256').update(issuer, 'utf8').digest('hex').slice(0, 12)}:${sub}`;
}

/** RFC 8176 `amr` values that name a second factor (case-insensitive). `pwd` and friends do not. */
const MULTI_FACTOR_AMR = new Set(['mfa', 'otp', 'hwk', 'swk', 'sms', 'fido', 'webauthn', 'totp']);

/** True when the ID token reports a multi-factor `amr` value or an admin-listed `acr`. */
export function reportsSecondFactor(
  assurance: AuthAssurance | undefined,
  acrValues: readonly string[],
): boolean {
  if (!assurance) {
    return false;
  }
  if (assurance.amr.some((value) => MULTI_FACTOR_AMR.has(value.toLowerCase()))) {
    return true;
  }
  const acr = assurance.acr?.toLowerCase();
  return acr !== undefined && acrValues.some((value) => value.toLowerCase() === acr);
}

/** `amr` and `acr` come from the signed ID token only, never from the userinfo response. */
function extractAssurance(idClaims: Record<string, unknown>): AuthAssurance {
  const rawAmr = idClaims.amr;
  const amr = Array.isArray(rawAmr)
    ? rawAmr.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100).slice(0, 20)
    : typeof rawAmr === 'string' && rawAmr.length > 0 && rawAmr.length <= 100
      ? [rawAmr]
      : [];
  return { amr, acr: claimString(idClaims, 'acr', 200) };
}

function buildIdentity(claims: Record<string, unknown>, cfg: OidcEffectiveConfig): AuthIdentity {
  const sub = claims.sub;
  if (typeof sub !== 'string' || sub.length === 0 || sub.length > 180) {
    throw new Error('ID token subject is invalid');
  }
  const emailRaw = claimString(claims, 'email', 320);
  const email = emailRaw !== null && emailRaw.includes('@') ? emailRaw : null;
  const verifiedClaim = claims.email_verified === true || claims.email_verified === 'true';
  const username =
    claimString(claims, 'preferred_username', 100) ??
    claimString(claims, 'name', 100) ??
    (email !== null ? email.split('@')[0] ?? null : null) ??
    sub.slice(0, 40);
  const picture = claimString(claims, 'picture', 500);
  const thumb = picture !== null && picture.startsWith('https://') ? picture : null;
  const groups = extractGroups(claims, cfg.groupsClaim);
  return {
    provider: OIDC_PROVIDER_ID,
    externalId: oidcExternalId(cfg.issuer, sub),
    username,
    email,
    emailVerified: email !== null && (verifiedClaim || cfg.trustProviderEmails),
    thumb,
    role: cfg.adminGroups.length > 0 && matchesAny(groups, cfg.adminGroups) ? 'admin' : 'user',
  };
}

export interface OidcProviderOptions extends OidcClientOptions {
  readonly settings: OidcSettingsStore;
  readonly redirectUri: () => string;
}

export function createOidcAuthProvider(
  options: OidcProviderOptions,
): AuthProviderAdapter & { readonly client: OidcClient } {
  const client = createOidcClient(options);
  const { settings } = options;

  return {
    id: OIDC_PROVIDER_ID,
    get label(): string {
      return settings.effective().label;
    },
    kind: 'redirect',
    handlesCallback: true,
    providesSecondFactor: true,
    secondFactorReported: (identity) => reportsSecondFactor(identity.assurance, settings.effective().mfaAcrValues),
    client,
    isConfigured: () => settings.isConfigured(),
    canGrantAdmin: () => settings.isConfigured() && settings.effective().adminGroups.length > 0,
    signInPolicy(): IdentitySignInPolicy {
      const cfg = settings.effective();
      return { matchByVerifiedEmail: cfg.matchByVerifiedEmail, autoRegister: cfg.autoRegister };
    },

    async start() {
      const cfg = settings.effective();
      const disco = await client.discover(cfg.issuer);
      if (!disco.pkceS256) {
        throw new OidcUpstreamError('Identity provider does not support PKCE S256');
      }
      const codeVerifier = b64url(randomBytes(48));
      const challenge = b64url(createHash('sha256').update(codeVerifier, 'ascii').digest());
      const state = b64url(randomBytes(32));
      const nonce = b64url(randomBytes(32));
      const supported = disco.scopesSupported;
      const scopes = ['openid', 'profile', 'email'];
      if (supported === null || supported.includes('groups')) {
        scopes.push('groups');
      }
      const url = new URL(disco.authorizationEndpoint);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', cfg.clientId);
      url.searchParams.set('redirect_uri', options.redirectUri());
      url.searchParams.set('scope', scopes.join(' '));
      url.searchParams.set('state', state);
      url.searchParams.set('nonce', nonce);
      url.searchParams.set('code_challenge', challenge);
      url.searchParams.set('code_challenge_method', 'S256');
      return {
        clientRef: state,
        authUrl: url.toString(),
        secret: JSON.stringify({ codeVerifier, nonce }),
      };
    },

    async complete({ secret, input }) {
      const code =
        typeof input === 'object' && input !== null && typeof (input as { code?: unknown }).code === 'string'
          ? (input as { code: string }).code
          : '';
      if (code.length === 0 || code.length > 4096) {
        return { status: 'pending' };
      }
      let pending: z.infer<typeof PendingSecretSchema>;
      try {
        pending = PendingSecretSchema.parse(JSON.parse(secret));
      } catch {
        return { status: 'denied', reason: 'Invalid or expired sign-in session', code: 'invalid_session' };
      }

      const cfg = settings.effective();
      const disco = await client.discover(cfg.issuer);

      let tokens: Awaited<ReturnType<OidcClient['exchangeCode']>>;
      try {
        tokens = await client.exchangeCode(disco, cfg, {
          code,
          codeVerifier: pending.codeVerifier,
          redirectUri: options.redirectUri(),
        });
      } catch (error) {
        // A 4xx from the token endpoint (invalid_grant, bad client) is a refusal, not an outage.
        if (error instanceof OidcUpstreamError && /HTTP 4\d\d/.test(error.message)) {
          options.logger.warn({ err: error.message }, 'OIDC token exchange was refused');
          return { status: 'denied', reason: 'The identity provider refused the sign-in', code: 'token_exchange_failed' };
        }
        throw error;
      }

      let idClaims: Record<string, unknown>;
      try {
        idClaims = await client.verifyIdToken(tokens.id_token, disco, cfg, pending.nonce);
      } catch (error) {
        if (error instanceof OidcUpstreamError) {
          throw error;
        }
        options.logger.warn(
          { err: error instanceof Error ? error.constructor.name : 'Unknown error' },
          'OIDC ID token verification failed',
        );
        return { status: 'denied', reason: OIDC_DENIED_VERIFY_REASON, code: 'invalid_token' };
      }

      const userInfo = tokens.access_token
        ? await client.fetchUserInfo(disco, tokens.access_token, String(idClaims.sub))
        : {};
      const claims = { ...userInfo, ...idClaims };
      const identity: AuthIdentity = { ...buildIdentity(claims, cfg), assurance: extractAssurance(idClaims) };

      if (cfg.allowedGroups.length > 0) {
        const groups = extractGroups(claims, cfg.groupsClaim);
        const allowed =
          matchesAny(groups, cfg.allowedGroups) ||
          (cfg.adminGroups.length > 0 && matchesAny(groups, cfg.adminGroups));
        if (!allowed) {
          return { status: 'denied', reason: OIDC_DENIED_GROUP_REASON, code: 'not_in_group' };
        }
      }
      return { status: 'ok', identity };
    },
  };
}
