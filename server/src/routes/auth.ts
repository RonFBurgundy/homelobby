import type Database from 'better-sqlite3';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  MFA_SETUP_REQUIRED_CODE,
  type AuthUser,
  type AuthCompleteResponse,
  AuthCompleteRequestSchema,
  AuthCompleteResponseSchema,
  AuthCredentialsRequestSchema,
  AuthMeResponseSchema,
  AuthProvidersResponseSchema,
  AuthStartRequestSchema,
  AuthStartResponseSchema,
  MfaVerifyRequestSchema,
  PlexPinPollRequestSchema,
  PlexPinStartResponseSchema,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { getUserById, previewIdentityUser, resolveIdentityUser } from '../db/index.js';
import { getAdminServiceBySlug, userIsAllowlisted } from '../db/services.js';
import {
  clearSessionCookie,
  createAuthPreHandlers,
  createSession,
  getSessionByToken,
  revokeAllUserSessions,
  revokeSession,
  SESSION_COOKIE_NAME,
  setSessionCookie,
} from '../security/sessions.js';
import { requestCookieSecurity } from '../security/cookieOptions.js';
import {
  type AuthIdentity,
  type AuthProviderAdapter,
  type AuthProviderRegistry,
  createAuthProviderRegistry,
  createMfaTicketStore,
  createPendingStore,
  MFA_TICKET_COOKIE_MAX_AGE_SECONDS,
  createPlexAuthProvider,
  PENDING_COOKIE_MAX_AGE_SECONDS,
  PLEX_PROVIDER_ID,
} from '../services/auth/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';
import { createFailureLimiter } from '../security/failureLimiter.js';
import { ipOnlyRateLimit } from '../security/rateLimit.js';
import { createAdminBootstrap } from '../services/auth/adminBootstrap.js';
import { adminMfaSetupRequired, readMfaPolicy } from '../security/mfaPolicy.js';
import { createTotpService, type TotpService } from '../services/totp/index.js';

export const PLEX_PIN_COOKIE_NAME = 'homelobby_plex_pin';
/** Pending-sign-in nonce cookie for every non-Plex provider (scoped by path to `/api/auth/<provider>`). */
export const AUTH_PENDING_COOKIE_NAME = 'homelobby_auth_pending';
const CREDENTIAL_MAX_FAILURES = 10;
const CREDENTIAL_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const NOT_REGISTERED_MESSAGE = 'No account for this sign-in. Ask an admin for access.';
/** Pending second-factor ticket cookie, scoped to `/api/auth/mfa`. */
export const MFA_TICKET_COOKIE_NAME = 'homelobby_mfa_ticket';
const MFA_TICKET_COOKIE_PATH = '/api/auth/mfa';

export interface AuthRoutesOptions {
  readonly db: Database.Database;
  readonly config: AppConfig;
  readonly plexAuth: PlexAuthClient;
  /** Sign-in provider registry; defaults to a registry holding only the Plex adapter. */
  readonly authProviders?: AuthProviderRegistry;
  /** Authenticator-app service; defaults to one backed by `db` and the session secret. */
  readonly totp?: TotpService;
  /** App name used as the authenticator issuer label. */
  readonly appName?: () => string;
  readonly onSignIn?: (user: AuthUser) => void;
}

function pendingCookieName(providerId: string): string {
  return providerId === PLEX_PROVIDER_ID ? PLEX_PIN_COOKIE_NAME : AUTH_PENDING_COOKIE_NAME;
}

function pendingCookiePath(providerId: string): string {
  return `/api/auth/${providerId}`;
}

function originOf(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

type ForwardUrlResult =
  | { readonly ok: true; readonly url: string | undefined }
  | { readonly ok: false; readonly error: string };

/** Validate the optional post-sign-in forward URL: http(s), no credentials, same origin as this app. */
function validateForwardUrl(
  rawForwardUrl: string | undefined,
  request: FastifyRequest,
  config: AppConfig,
): ForwardUrlResult {
  if (rawForwardUrl === undefined) {
    return { ok: true, url: undefined };
  }
  let parsedForward: URL;
  try {
    parsedForward = new URL(rawForwardUrl);
  } catch {
    return { ok: false, error: 'Invalid forwardUrl' };
  }
  if (
    (parsedForward.protocol !== 'http:' && parsedForward.protocol !== 'https:') ||
    parsedForward.username.length > 0 ||
    parsedForward.password.length > 0
  ) {
    return { ok: false, error: 'Invalid forwardUrl' };
  }

  const allowedOrigins = new Set<string>();
  if (config.appOrigin) {
    const configured = originOf(config.appOrigin);
    if (configured) {
      allowedOrigins.add(configured);
    }
  }
  for (const extra of config.additionalOrigins) {
    allowedOrigins.add(extra);
  }
  const hostHeader = typeof request.headers.host === 'string' ? request.headers.host : '';
  if (hostHeader.length > 0) {
    const fromHost = originOf(`${request.protocol}://${hostHeader}`);
    if (fromHost) {
      allowedOrigins.add(fromHost);
    }
  }

  const originHeader = typeof request.headers.origin === 'string' ? request.headers.origin : '';
  const matchesRequestOrigin = originHeader.length === 0 || originHeader === parsedForward.origin;
  if (!allowedOrigins.has(parsedForward.origin) || !matchesRequestOrigin) {
    return { ok: false, error: 'Invalid forwardUrl origin' };
  }
  return { ok: true, url: parsedForward.toString() };
}

function parseUserIdParam(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return null;
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return null;
  }
  return id;
}

/**
 * Makes a value safe for a response header: control characters are dropped and anything outside
 * ASCII is percent-encoded as UTF-8 (Node throws on characters above U+00FF).
 */
function sanitizeHeaderValue(value: string): string {
  return value
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd')
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .trim()
    .replace(/[^\u0020-\u007e]/gu, (ch) => encodeURIComponent(ch));
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  opts: AuthRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.config.sessionSecret,
  );
  const pendingStore = createPendingStore();
  // Per-account guess budget on credential sign-ins, on top of the per-IP route limit.
  const credentialFailures = createFailureLimiter({
    maxFailures: CREDENTIAL_MAX_FAILURES,
    windowMs: CREDENTIAL_FAILURE_WINDOW_MS,
  });
  const mfaTickets = createMfaTicketStore();
  const totp =
    opts.totp ??
    createTotpService({
      db: opts.db,
      sessionSecret: opts.config.sessionSecret,
      issuer: opts.appName ?? ((): string => opts.config.appName),
    });
  const registry = opts.authProviders ?? createAuthProviderRegistry();
  if (!registry.get(PLEX_PROVIDER_ID)) {
    registry.register(
      createPlexAuthProvider(
        opts.plexAuth,
        () => opts.config.plexServerUrl.length > 0 && opts.config.plexServerToken.length > 0,
      ),
    );
  }
  const plexProvider = registry.get(PLEX_PROVIDER_ID);
  const adminBootstrap = createAdminBootstrap({ db: opts.db, registry, logger: app.log });
  adminBootstrap.logStatus({ force: true });

  app.get('/api/auth/me', async (request) => {
    const rawToken = request.cookies[SESSION_COOKIE_NAME];
    if (typeof rawToken === 'string' && rawToken.length > 0) {
      const session = getSessionByToken(
        opts.db,
        rawToken,
        new Date(),
        opts.config.sessionSecret,
      );
      if (session) {
        return AuthMeResponseSchema.parse({
          authenticated: true,
          user: session.user,
          csrfToken: session.csrfToken,
          mfaSetupRequired: adminMfaSetupRequired(opts.db, session.user),
        });
      }
    }

    return AuthMeResponseSchema.parse({
      authenticated: false,
      user: null,
    });
  });

  app.get<{ Querystring: { service?: string; redirect?: string } }>(
    '/api/auth/verify',
    {
      config: {
        rateLimit: false,
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      const rawToken = request.cookies[SESSION_COOKIE_NAME];
      const session =
        typeof rawToken === 'string' && rawToken.length > 0
          ? getSessionByToken(opts.db, rawToken, new Date(), opts.config.sessionSecret)
          : null;

      if (!session) {
        const shouldRedirect =
          request.query.redirect === '1' || request.query.redirect === 'true';
        if (shouldRedirect) {
          const loginUrl = `${new URL(opts.config.appOrigin).origin}/`;
          return reply.code(302).header('Location', loginUrl).send();
        }
        return reply.code(401).send({ error: 'Authentication required' });
      }

      // Same admin policy HomeLobby's own admin routes enforce: an admin who still owes an authenticator
      // is not handed `Remote-Role: admin` until they enrol.
      if (adminMfaSetupRequired(opts.db, session.user)) {
        if (request.query.redirect === '1' || request.query.redirect === 'true') {
          return reply
            .code(302)
            .header('Location', `${new URL(opts.config.appOrigin).origin}/`)
            .send();
        }
        return reply
          .code(403)
          .send({ error: 'Set up an authenticator app to use admin features.', code: MFA_SETUP_REQUIRED_CODE });
      }

      const rawSlug = typeof request.query.service === 'string' ? request.query.service.trim() : '';
      if (rawSlug.length > 0) {
        const service = getAdminServiceBySlug(opts.db, rawSlug);
        if (!service || !service.enabled) {
          return reply.code(403).send({ error: 'Service access denied' });
        }
        if (session.user.role !== 'admin') {
          if (service.visibility === 'admin_only') {
            return reply.code(403).send({ error: 'Service access denied' });
          }
          if (
            service.visibility === 'allowlist' &&
            !userIsAllowlisted(opts.db, session.user, service.allowedSubjects)
          ) {
            return reply.code(403).send({ error: 'Service access denied' });
          }
        }
      }

      const safeUsername = sanitizeHeaderValue(session.user.username);
      const safeRole = sanitizeHeaderValue(session.user.role);

      reply.header('Remote-User', safeUsername);
      reply.header('Remote-Role', safeRole);
      reply.header('X-Auth-User', safeUsername);
      reply.header('X-Auth-Role', safeRole);
      if (session.user.plexUserId !== null) {
        reply.header('X-Plex-User-Id', sanitizeHeaderValue(session.user.plexUserId));
      }
      if (session.user.subject) {
        reply.header('Remote-Subject', sanitizeHeaderValue(session.user.subject));
      }
      if (session.user.email && session.user.emailVerified === true) {
        reply.header('Remote-Email', sanitizeHeaderValue(session.user.email));
      }

      return reply.code(200).send();
    },
  );

  function setPendingCookie(request: FastifyRequest, reply: FastifyReply, providerId: string, nonce: string): void {
    reply.setCookie(pendingCookieName(providerId), nonce, {
      httpOnly: true,
      sameSite: 'lax',
      secure: requestCookieSecurity(request, opts.config).secure,
      path: pendingCookiePath(providerId),
      maxAge: PENDING_COOKIE_MAX_AGE_SECONDS,
    });
  }

  function clearPendingCookie(request: FastifyRequest, reply: FastifyReply, providerId: string): void {
    reply.clearCookie(pendingCookieName(providerId), {
      httpOnly: true,
      sameSite: 'lax',
      secure: requestCookieSecurity(request, opts.config).secure,
      path: pendingCookiePath(providerId),
    });
  }

  /**
   * Resolve the local user for a verified identity, create the session and run the sign-in hook.
   * Returns null when the provider's policy refuses to create an account (the caller answers).
   */
  function completeSignIn(
    identity: AuthIdentity,
    adapter: AuthProviderAdapter,
    request: FastifyRequest,
    reply: FastifyReply,
  ): AuthCompleteResponse | null {
    const policy = adapter.signInPolicy();
    const preview = previewIdentityUser(opts.db, identity, policy);
    if (preview.status === 'not_registered') {
      return null;
    }

    const skipsOwnMfa =
      adapter.providesSecondFactor === true &&
      readMfaPolicy(opts.db).trustProviderMfa &&
      (adapter.secondFactorReported ? adapter.secondFactorReported(identity) : true);

    if (
      preview.status === 'ok' &&
      preview.linked === 'email' &&
      !skipsOwnMfa &&
      totp.isEnabled(preview.userId)
    ) {
      // Defer persisting a new email link until the second factor succeeds so a blocked attacker
      // never leaves their identity attached to the target account.
      reply.setCookie(
        MFA_TICKET_COOKIE_NAME,
        mfaTickets.issue(preview.userId, adapter.id, {
          clientKey: request.ip,
          pendingLink: { identity, policy },
        }),
        {
          httpOnly: true,
          sameSite: 'lax',
          secure: requestCookieSecurity(request, opts.config).secure,
          path: MFA_TICKET_COOKIE_PATH,
          maxAge: MFA_TICKET_COOKIE_MAX_AGE_SECONDS,
        },
      );
      return { status: 'mfa_required' };
    }

    const resolved = resolveIdentityUser(opts.db, identity, policy);
    if (resolved.status === 'not_registered') {
      return null;
    }
    const user = getUserById(opts.db, resolved.userId);
    if (!user) {
      throw new Error('Signed-in user could not be loaded');
    }

    if (!skipsOwnMfa && totp.isEnabled(user.id)) {
      // First factor passed but no session yet: hand out a short-lived single-use ticket instead.
      reply.setCookie(
        MFA_TICKET_COOKIE_NAME,
        mfaTickets.issue(user.id, adapter.id, { clientKey: request.ip }),
        {
          httpOnly: true,
          sameSite: 'lax',
          secure: requestCookieSecurity(request, opts.config).secure,
          path: MFA_TICKET_COOKIE_PATH,
          maxAge: MFA_TICKET_COOKIE_MAX_AGE_SECONDS,
        },
      );
      return { status: 'mfa_required' };
    }

    return finishSession(user, adapter.id, request, reply);
  }

  /** Create the session, run the sign-in hook and set the cookie. Shared by direct and second-factor sign-in. */
  function finishSession(
    signedInUser: AuthUser,
    providerId: string,
    request: FastifyRequest,
    reply: FastifyReply,
  ): AuthCompleteResponse {
    // Bootstrap happens here, at session creation, so a pending second factor never promotes anyone.
    const user = adminBootstrap.promoteIfFirst(signedInUser, providerId);
    const session = createSession(opts.db, {
      userId: user.id,
      ttlDays: opts.config.sessionTtlDays,
      userAgent: request.headers['user-agent'],
      ipAddress: request.ip,
      sessionSecret: opts.config.sessionSecret,
    });

    if (opts.onSignIn) {
      try {
        opts.onSignIn(user);
      } catch (hookError) {
        request.log.warn(
          { err: hookError instanceof Error ? hookError.message : 'Unknown error' },
          'Sign-in account linking hook failed',
        );
      }
    }

    setSessionCookie(request, reply, session.rawToken, opts.config);
    return { status: 'authenticated', user, csrfToken: session.csrfToken };
  }

  /** Validate the request, call the adapter and remember its secret. Sends the error reply itself and returns null on failure. */
  async function performStart(
    adapter: AuthProviderAdapter,
    request: FastifyRequest,
    reply: FastifyReply,
    invalidBodyMessage: string,
  ): Promise<{
    readonly clientRef: string;
    readonly authUrl: string | undefined;
    readonly publicData: Readonly<Record<string, string | number>>;
  } | null> {
    let rawForwardUrl: string | undefined;
    if (request.body !== undefined && request.body !== null) {
      const parsedBody = AuthStartRequestSchema.safeParse(request.body);
      if (!parsedBody.success) {
        reply.code(400).send({ error: invalidBodyMessage });
        return null;
      }
      rawForwardUrl = parsedBody.data.forwardUrl;
    }
    const forward = validateForwardUrl(rawForwardUrl, request, opts.config);
    if (!forward.ok) {
      reply.code(400).send({ error: forward.error });
      return null;
    }

    try {
      const started = await adapter.start?.({ forwardUrl: forward.url });
      if (!started) {
        reply.code(400).send({ error: 'This sign-in method does not use a redirect' });
        return null;
      }
      const nonce = pendingStore.put(adapter.id, started.clientRef, started.secret, request.ip);
      setPendingCookie(request, reply, adapter.id, nonce);
      return {
        clientRef: started.clientRef,
        authUrl: started.authUrl,
        publicData: started.publicData ?? {},
      };
    } catch (error) {
      request.log.error(
        { provider: adapter.id, err: error instanceof Error ? error.message : 'Unknown error' },
        'Failed to initiate sign-in',
      );
      reply.code(502).send({ error: `Unable to initiate ${adapter.label} sign-in` });
      return null;
    }
  }

  /** Poll/complete a pending redirect sign-in. Always sends or returns the full response. */
  async function performComplete(
    adapter: AuthProviderAdapter,
    clientRef: string,
    input: unknown,
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<unknown> {
    const rawCookie = request.cookies[pendingCookieName(adapter.id)];
    const claim = pendingStore.claim(
      adapter.id,
      clientRef,
      typeof rawCookie === 'string' ? rawCookie : undefined,
    );
    if (claim.status === 'invalid') {
      return reply.code(400).send({ error: 'Invalid or expired sign-in session' });
    }
    if (claim.status === 'busy') {
      return AuthCompleteResponseSchema.parse({ status: 'pending' });
    }

    let outcome: Awaited<ReturnType<NonNullable<AuthProviderAdapter['complete']>>> | undefined;
    try {
      outcome = await adapter.complete?.({ clientRef, secret: claim.secret, input });
    } catch (error) {
      pendingStore.release(adapter.id, clientRef);
      request.log.error(
        { provider: adapter.id, err: error instanceof Error ? error.message : 'Unknown error' },
        'Failed to complete sign-in',
      );
      return reply.code(502).send({ error: `Unable to verify ${adapter.label} sign-in` });
    }

    if (!outcome || outcome.status === 'pending') {
      pendingStore.release(adapter.id, clientRef);
      return AuthCompleteResponseSchema.parse({ status: 'pending' });
    }

    // Atomically consume the pending entry before creating any session (prevents replay).
    if (!pendingStore.consume(adapter.id, clientRef)) {
      return reply.code(400).send({ error: 'Invalid or expired sign-in session' });
    }
    if (outcome.status === 'denied') {
      // The entry is already consumed above, so a re-poll answers 400 instead of hanging on `pending`.
      return reply.code(403).send({ error: outcome.reason });
    }

    const response = completeSignIn(outcome.identity, adapter, request, reply);
    if (!response) {
      return reply.code(403).send({ error: NOT_REGISTERED_MESSAGE });
    }
    clearPendingCookie(request, reply, adapter.id);
    return AuthCompleteResponseSchema.parse(response);
  }

  /**
   * Browser return from an external identity provider (`GET /api/auth/<id>/callback`).
   * The nonce cookie (path `/api/auth/<id>`, SameSite=Lax so it rides the top-level redirect back)
   * proves this browser started the sign-in; the state is consumed before any session exists.
   * Always ends in a redirect to the app, with a short `auth_error` code on failure.
   */
  async function performCallback(
    adapter: AuthProviderAdapter,
    query: Readonly<Record<string, unknown>>,
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<unknown> {
    const fail = (code: string, clearCookie = true): FastifyReply => {
      if (clearCookie) {
        clearPendingCookie(request, reply, adapter.id);
      }
      return reply
        .header('Cache-Control', 'no-store')
        .code(302)
        .header('Location', `/?auth_error=${encodeURIComponent(code)}`)
        .send();
    };
    const asString = (value: unknown): string =>
      typeof value === 'string' && value.length <= 4096 ? value : '';
    const state = asString(query.state);
    const code = asString(query.code);
    const rawCookie = request.cookies[pendingCookieName(adapter.id)];
    const claim =
      state.length > 0
        ? pendingStore.claim(adapter.id, state, typeof rawCookie === 'string' ? rawCookie : undefined)
        : ({ status: 'invalid' } as const);
    if (claim.status !== 'ok') {
      // Leave the cookie alone: a stray or forged callback must not cancel a sign-in in progress.
      return fail('invalid_session', false);
    }

    const providerError = asString(query.error);
    if (providerError.length > 0 || code.length === 0) {
      pendingStore.consume(adapter.id, state);
      return fail(providerError === 'access_denied' ? 'access_denied' : 'provider_error');
    }

    let outcome: Awaited<ReturnType<NonNullable<AuthProviderAdapter['complete']>>> | undefined;
    try {
      outcome = await adapter.complete?.({ clientRef: state, secret: claim.secret, input: { code } });
    } catch (error) {
      pendingStore.consume(adapter.id, state);
      request.log.error(
        { provider: adapter.id, err: error instanceof Error ? error.message : 'Unknown error' },
        'Failed to complete sign-in callback',
      );
      return fail('provider_error');
    }

    // Consume before any session exists so a replayed state cannot sign in twice.
    if (!pendingStore.consume(adapter.id, state)) {
      return fail('invalid_session');
    }
    if (!outcome || outcome.status === 'pending') {
      return fail('provider_error');
    }
    if (outcome.status === 'denied') {
      request.log.warn({ provider: adapter.id, reason: outcome.reason }, 'Sign-in callback denied');
      const safeCode = outcome.code && /^[a-z_]{1,40}$/.test(outcome.code) ? outcome.code : 'denied';
      return fail(safeCode);
    }
    const response = completeSignIn(outcome.identity, adapter, request, reply);
    if (!response) {
      return fail('no_account');
    }
    clearPendingCookie(request, reply, adapter.id);
    // A second factor is still owed: no session yet, so land on the app's code screen (the ticket rides the cookie).
    const location = response.status === 'mfa_required' ? '/?mfa=1' : '/';
    return reply.header('Cache-Control', 'no-store').code(302).header('Location', location).send();
  }

  function resolveProvider(
    id: string,
    kinds: AuthProviderAdapter['kind'] | readonly AuthProviderAdapter['kind'][],
  ): { readonly adapter: AuthProviderAdapter } | { readonly status: 400 | 404; readonly error: string } {
    const adapter = registry.get(id);
    if (!adapter || !adapter.isConfigured()) {
      return { status: 404, error: 'Unknown sign-in provider' };
    }
    if (!(Array.isArray(kinds) ? kinds : [kinds]).includes(adapter.kind)) {
      return { status: 400, error: 'This sign-in method is not supported by that provider' };
    }
    return { adapter };
  }

  /** Let adapters refresh cached upstream capability checks; a failing refresh never blocks the other providers. */
  async function refreshProviders(adapters: readonly AuthProviderAdapter[], request: FastifyRequest): Promise<void> {
    await Promise.all(
      adapters.map(async (adapter) => {
        try {
          await adapter.refresh?.();
        } catch (error) {
          request.log.warn(
            { provider: adapter.id, err: error instanceof Error ? error.message : 'Unknown error' },
            'Failed to refresh sign-in provider',
          );
        }
      }),
    );
  }

  app.get('/api/auth/providers', async (request) => {
    adminBootstrap.logStatus();
    await refreshProviders(registry.list(), request);
    return AuthProvidersResponseSchema.parse({
      providers: registry
        .listConfigured()
        .map((adapter) => ({ id: adapter.id, label: adapter.label, kind: adapter.kind })),
    });
  });

  app.post<{ Params: { provider: string } }>(
    '/api/auth/:provider/start',
    {
      config: {
        rateLimit: ipOnlyRateLimit(20, '15 minutes'),
      },
    },
    async (request, reply) => {
      await refreshProviders(registry.list().filter((a) => a.id === request.params.provider), request);
      const resolved = resolveProvider(request.params.provider, ['redirect', 'code']);
      if (!('adapter' in resolved)) {
        return reply.code(resolved.status).send({ error: resolved.error });
      }
      const started = await performStart(
        resolved.adapter,
        request,
        reply,
        'Invalid sign-in request',
      );
      if (!started) {
        return reply;
      }
      return AuthStartResponseSchema.parse({
        ...started.publicData,
        clientRef: started.clientRef,
        ...(started.authUrl ? { authUrl: started.authUrl } : {}),
      });
    },
  );

  app.get<{ Params: { provider: string }; Querystring: Record<string, unknown> }>(
    '/api/auth/:provider/callback',
    {
      config: {
        rateLimit: ipOnlyRateLimit(60, '15 minutes'),
      },
    },
    async (request, reply) => {
      const adapter = registry.get(request.params.provider);
      if (!adapter || !adapter.isConfigured() || adapter.kind !== 'redirect' || !adapter.handlesCallback) {
        return reply.code(404).send({ error: 'Unknown sign-in provider' });
      }
      return performCallback(adapter, request.query, request, reply);
    },
  );

  app.post<{ Params: { provider: string } }>(
    '/api/auth/:provider/complete',
    {
      config: {
        rateLimit: ipOnlyRateLimit(600, '15 minutes'),
      },
    },
    async (request, reply) => {
      await refreshProviders(registry.list().filter((a) => a.id === request.params.provider), request);
      const resolved = resolveProvider(request.params.provider, ['redirect', 'code']);
      if (!('adapter' in resolved)) {
        return reply.code(resolved.status).send({ error: resolved.error });
      }
      const parsedBody = AuthCompleteRequestSchema.safeParse(request.body);
      if (!parsedBody.success) {
        return reply.code(400).send({ error: 'Invalid sign-in request' });
      }
      return performComplete(
        resolved.adapter,
        parsedBody.data.clientRef,
        parsedBody.data.input,
        request,
        reply,
      );
    },
  );

  app.post<{ Params: { provider: string } }>(
    '/api/auth/:provider/credentials',
    {
      config: {
        rateLimit: ipOnlyRateLimit(10, '15 minutes'),
      },
    },
    async (request, reply) => {
      const resolved = resolveProvider(request.params.provider, 'credentials');
      if (!('adapter' in resolved)) {
        return reply.code(resolved.status).send({ error: resolved.error });
      }
      const { adapter } = resolved;
      const parsedBody = AuthCredentialsRequestSchema.safeParse(request.body);
      if (!parsedBody.success) {
        return reply.code(400).send({ error: 'Invalid sign-in request' });
      }

      const throttleKey = `${adapter.id}:${parsedBody.data.username.trim().toLowerCase()}`;
      if (credentialFailures.isBlocked(throttleKey)) {
        request.log.warn({ provider: adapter.id }, 'Credentials sign-in throttled for account');
        return reply
          .code(429)
          .send({ error: 'Too many sign-in attempts. Please wait a few minutes and try again.' });
      }

      let outcome: Awaited<ReturnType<NonNullable<AuthProviderAdapter['verifyCredentials']>>> | undefined;
      try {
        outcome = await adapter.verifyCredentials?.({
          username: parsedBody.data.username,
          password: parsedBody.data.password,
        });
      } catch (error) {
        request.log.error(
          { provider: adapter.id, err: error instanceof Error ? error.message : 'Unknown error' },
          'Failed to verify credentials sign-in',
        );
        return reply.code(502).send({ error: `Unable to verify ${adapter.label} sign-in` });
      }
      if (!outcome || outcome.status === 'denied') {
        credentialFailures.recordFailure(throttleKey);
        request.log.warn(
          { provider: adapter.id, reason: outcome?.reason ?? 'unsupported' },
          'Credentials sign-in denied',
        );
        return reply
          .code(401)
          .send({ error: (outcome?.status === 'denied' ? outcome.message : undefined) ?? 'Invalid username or password' });
      }

      credentialFailures.reset(throttleKey);
      const response = completeSignIn(outcome.identity, adapter, request, reply);
      if (!response) {
        return reply.code(403).send({ error: NOT_REGISTERED_MESSAGE });
      }
      return AuthCompleteResponseSchema.parse(response);
    },
  );

  app.post(
    '/api/auth/mfa/verify',
    {
      config: {
        rateLimit: ipOnlyRateLimit(20, '15 minutes'),
      },
    },
    async (request, reply) => {
      const clearTicketCookie = (): void => {
        reply.clearCookie(MFA_TICKET_COOKIE_NAME, {
          httpOnly: true,
          sameSite: 'lax',
          secure: requestCookieSecurity(request, opts.config).secure,
          path: MFA_TICKET_COOKIE_PATH,
        });
      };
      const parsedBody = MfaVerifyRequestSchema.safeParse(request.body);
      if (!parsedBody.success) {
        return reply.code(400).send({ error: 'Enter a code to continue' });
      }
      const rawTicket = request.cookies[MFA_TICKET_COOKIE_NAME];
      const ticket = mfaTickets.peek(typeof rawTicket === 'string' ? rawTicket : undefined);
      if (ticket.status !== 'ok' || typeof rawTicket !== 'string') {
        clearTicketCookie();
        return reply
          .code(401)
          .send({ error: 'Sign-in expired. Please sign in again.', code: 'mfa_ticket_invalid' });
      }

      const result = totp.verify(ticket.userId, parsedBody.data);
      if (!result.ok) {
        if (result.reason === 'locked') {
          return reply.code(429).send({ error: 'Too many wrong codes. Please wait a few minutes.' });
        }
        const destroyed = mfaTickets.recordFailure(rawTicket);
        request.log.warn(
          { userId: ticket.userId, provider: ticket.provider, reason: result.reason },
          'Second-factor verification failed',
        );
        if (destroyed) {
          clearTicketCookie();
          return reply.code(401).send({
            error: 'Too many wrong codes. Please sign in again.',
            code: 'mfa_ticket_invalid',
          });
        }
        return reply.code(401).send({ error: 'That code did not work. Try again.' });
      }

      if (!mfaTickets.consume(rawTicket)) {
        clearTicketCookie();
        return reply
          .code(401)
          .send({ error: 'Sign-in expired. Please sign in again.', code: 'mfa_ticket_invalid' });
      }
      if (ticket.pendingLink) {
        const linked = resolveIdentityUser(opts.db, ticket.pendingLink.identity, {
          matchByVerifiedEmail: ticket.pendingLink.policy.matchByVerifiedEmail,
          autoRegister: false,
        });
        if (linked.status !== 'ok' || linked.userId !== ticket.userId) {
          clearTicketCookie();
          return reply
            .code(401)
            .send({ error: 'Sign-in expired. Please sign in again.', code: 'mfa_ticket_invalid' });
        }
      }
      const user = getUserById(opts.db, ticket.userId);
      if (!user) {
        clearTicketCookie();
        return reply
          .code(401)
          .send({ error: 'Sign-in expired. Please sign in again.', code: 'mfa_ticket_invalid' });
      }
      clearTicketCookie();
      request.log.info(
        { userId: user.id, provider: ticket.provider, method: result.method },
        'Second-factor verification succeeded',
      );
      return AuthCompleteResponseSchema.parse(finishSession(user, ticket.provider, request, reply));
    },
  );

  // Legacy Plex endpoints: thin aliases onto the Plex adapter, request/response shapes unchanged.
  app.post(
    '/api/auth/plex/pin',
    {
      config: {
        rateLimit: ipOnlyRateLimit(20, '15 minutes'),
      },
    },
    async (request, reply) => {
      if (!plexProvider || !plexProvider.isConfigured()) {
        return reply.code(404).send({ error: 'Unknown sign-in provider' });
      }
      const started = await performStart(
        plexProvider,
        request,
        reply,
        'Invalid Plex sign-in request',
      );
      if (!started) {
        return reply;
      }
      return PlexPinStartResponseSchema.parse({
        pinId: started.publicData.pinId,
        code: started.publicData.code,
        authUrl: started.authUrl,
      });
    },
  );

  app.post(
    '/api/auth/plex/poll',
    {
      config: {
        rateLimit: ipOnlyRateLimit(600, '15 minutes'),
      },
    },
    async (request, reply) => {
      const parsedBody = PlexPinPollRequestSchema.safeParse(request.body);
      if (!parsedBody.success) {
        return reply.code(400).send({ error: 'Invalid PIN request' });
      }
      if (!plexProvider || !plexProvider.isConfigured()) {
        return reply.code(404).send({ error: 'Unknown sign-in provider' });
      }
      return performComplete(
        plexProvider,
        String(parsedBody.data.pinId),
        undefined,
        request,
        reply,
      );
    },
  );

  app.post(
    '/api/auth/logout',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      revokeSession(opts.db, authSession.rawToken, opts.config.sessionSecret);
      clearSessionCookie(request, reply, opts.config);
      return { ok: true };
    },
  );

  app.post(
    '/api/auth/logout-all',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const revokedCount = revokeAllUserSessions(opts.db, authSession.user.id);
      clearSessionCookie(request, reply, opts.config);
      return { ok: true, revokedCount };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/admin/users/:id/revoke-sessions',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const userId = parseUserIdParam(request.params.id);
      if (userId === null) {
        return reply.code(400).send({ error: 'Invalid user ID' });
      }

      const revokedCount = revokeAllUserSessions(opts.db, userId);
      return { ok: true, revokedCount };
    },
  );
}
