import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  type AuthUser,
  AuthMeResponseSchema,
  PlexPinPollRequestSchema,
  PlexPinPollResponseSchema,
  PlexPinStartRequestSchema,
  PlexPinStartResponseSchema,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { upsertUser } from '../db/index.js';
import { getAdminServiceBySlug } from '../db/services.js';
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
import type { PlexAuthClient } from '../services/plexAuth.js';
import { ipOnlyRateLimit } from '../security/rateLimit.js';

export const PLEX_PIN_COOKIE_NAME = 'homelobby_plex_pin';
const PLEX_PIN_TTL_MS = 10 * 60 * 1000;
const PLEX_PIN_COOKIE_MAX_AGE_SECONDS = 600;
const PLEX_PIN_COOKIE_PATH = '/api/auth/plex';
const MAX_PENDING_PINS = 512;

interface PendingPin {
  readonly code: string;
  readonly nonceHash: string;
  readonly expiresAtMs: number;
}

export interface AuthRoutesOptions {
  readonly db: Database.Database;
  readonly config: AppConfig;
  readonly plexAuth: PlexAuthClient;
  readonly onSignIn?: (user: AuthUser) => void;
}

function hashPinNonce(nonce: string): string {
  return createHash('sha256').update(nonce, 'utf8').digest('hex');
}

function verifyPinNonce(expectedHash: string, providedNonce: string | undefined): boolean {
  if (!providedNonce || providedNonce.length === 0) {
    return false;
  }
  const providedHash = hashPinNonce(providedNonce);
  const expectedBuf = Buffer.from(expectedHash, 'utf8');
  const providedBuf = Buffer.from(providedHash, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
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

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, '').trim();
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  opts: AuthRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.config.sessionSecret,
  );
  const pendingPins = new Map<number, PendingPin>();

  function prunePendingPins(nowMs: number): void {
    for (const [pinId, entry] of pendingPins.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        pendingPins.delete(pinId);
      }
    }
  }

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
            (session.user.plexUserId === null ||
              !service.allowedPlexUserIds.includes(session.user.plexUserId))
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
      if (session.user.email) {
        reply.header('Remote-Email', sanitizeHeaderValue(session.user.email));
      }

      return reply.code(200).send();
    },
  );

  app.post(
    '/api/auth/plex/pin',
    {
      config: {
        rateLimit: ipOnlyRateLimit(20, '15 minutes'),
      },
    },
    async (request, reply) => {
      let validatedForwardUrl: string | undefined;
      if (request.body !== undefined && request.body !== null) {
        const parsedBody = PlexPinStartRequestSchema.safeParse(request.body);
        if (!parsedBody.success) {
          return reply.code(400).send({ error: 'Invalid Plex sign-in request' });
        }
        if (parsedBody.data.forwardUrl !== undefined) {
          let parsedForward: URL;
          try {
            parsedForward = new URL(parsedBody.data.forwardUrl);
          } catch {
            return reply.code(400).send({ error: 'Invalid forwardUrl' });
          }

          if (
            (parsedForward.protocol !== 'http:' && parsedForward.protocol !== 'https:') ||
            parsedForward.username.length > 0 ||
            parsedForward.password.length > 0
          ) {
            return reply.code(400).send({ error: 'Invalid forwardUrl' });
          }

          const allowedOrigins = new Set<string>();
          if (opts.config.appOrigin) {
            try {
              allowedOrigins.add(new URL(opts.config.appOrigin).origin);
            } catch {
              // Ignore malformed config origin
            }
          }
          const hostHeader = typeof request.headers.host === 'string' ? request.headers.host : '';
          if (hostHeader.length > 0) {
            try {
              allowedOrigins.add(new URL(`${request.protocol}://${hostHeader}`).origin);
            } catch {
              // Ignore malformed host header
            }
          }

          const originHeader =
            typeof request.headers.origin === 'string' ? request.headers.origin : '';
          const matchesRequestOrigin =
            originHeader.length === 0 || originHeader === parsedForward.origin;

          if (!allowedOrigins.has(parsedForward.origin) || !matchesRequestOrigin) {
            return reply.code(400).send({ error: 'Invalid forwardUrl origin' });
          }

          validatedForwardUrl = parsedForward.toString();
        }
      }

      try {
        const pin = await opts.plexAuth.createPin(
          validatedForwardUrl ? { forwardUrl: validatedForwardUrl } : undefined,
        );
        const nowMs = Date.now();
        prunePendingPins(nowMs);
        if (!pendingPins.has(pin.pinId) && pendingPins.size >= MAX_PENDING_PINS) {
          const oldestKey = pendingPins.keys().next().value;
          if (oldestKey !== undefined) {
            pendingPins.delete(oldestKey);
          }
        }

        const nonce = randomBytes(32).toString('hex');
        pendingPins.set(pin.pinId, {
          code: pin.code,
          nonceHash: hashPinNonce(nonce),
          expiresAtMs: nowMs + PLEX_PIN_TTL_MS,
        });

        reply.setCookie(PLEX_PIN_COOKIE_NAME, nonce, {
          httpOnly: true,
          sameSite: 'lax',
          secure: opts.config.cookieSecure,
          path: PLEX_PIN_COOKIE_PATH,
          maxAge: PLEX_PIN_COOKIE_MAX_AGE_SECONDS,
        });

        return PlexPinStartResponseSchema.parse(pin);
      } catch (error) {
        request.log.error(
          { err: error instanceof Error ? error.message : 'Unknown error' },
          'Failed to initiate Plex PIN sign-in',
        );
        return reply.code(502).send({ error: 'Unable to initiate Plex sign-in' });
      }
    },
  );

  app.post(
    '/api/auth/plex/poll',
    {
      config: {
        rateLimit: ipOnlyRateLimit(180, '15 minutes'),
      },
    },
    async (request, reply) => {
      const parsedBody = PlexPinPollRequestSchema.safeParse(request.body);
      if (!parsedBody.success) {
        return reply.code(400).send({ error: 'Invalid PIN request' });
      }

      const pinId = parsedBody.data.pinId;
      const pending = pendingPins.get(pinId);
      const nowMs = Date.now();
      if (!pending || pending.expiresAtMs <= nowMs) {
        pendingPins.delete(pinId);
        return reply.code(400).send({ error: 'Invalid or expired sign-in session' });
      }

      const rawPinCookie = request.cookies[PLEX_PIN_COOKIE_NAME];
      const pinNonce = typeof rawPinCookie === 'string' ? rawPinCookie : undefined;
      if (!verifyPinNonce(pending.nonceHash, pinNonce)) {
        return reply.code(400).send({ error: 'Invalid or expired sign-in session' });
      }

      try {
        const { authToken } = await opts.plexAuth.checkPin(pinId, pending.code);
        if (!authToken) {
          return PlexPinPollResponseSchema.parse({ status: 'pending' });
        }

        // Atomically consume the pending PIN before creating any session (prevents replay)
        if (!pendingPins.delete(pinId)) {
          return reply.code(400).send({ error: 'Invalid or expired sign-in session' });
        }

        const plexUser = await opts.plexAuth.getPlexUser(authToken);
        const access = await opts.plexAuth.verifyServerAccess(plexUser.plexUserId);

        if (!access.allowed) {
          return reply.code(403).send({
            error: 'This Plex account does not have access to this server',
          });
        }

        const user = upsertUser(opts.db, {
          plexUserId: plexUser.plexUserId,
          username: plexUser.username,
          email: plexUser.email,
          thumb: plexUser.thumb,
          role: access.role,
        });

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

        reply.clearCookie(PLEX_PIN_COOKIE_NAME, {
          httpOnly: true,
          sameSite: 'lax',
          secure: opts.config.cookieSecure,
          path: PLEX_PIN_COOKIE_PATH,
        });
        setSessionCookie(reply, session.rawToken, opts.config);

        return PlexPinPollResponseSchema.parse({
          status: 'authenticated',
          user,
          csrfToken: session.csrfToken,
        });
      } catch (error) {
        request.log.error(
          { err: error instanceof Error ? error.message : 'Unknown error' },
          'Failed to poll Plex PIN sign-in',
        );
        return reply.code(502).send({ error: 'Unable to verify Plex sign-in' });
      }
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
      clearSessionCookie(reply, opts.config);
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
      clearSessionCookie(reply, opts.config);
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
