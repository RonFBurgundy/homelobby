import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  RecoveryCodesResponseSchema,
  TotpAdminListResponseSchema,
  TotpConfirmRequestSchema,
  TotpProofRequestSchema,
  TotpSetupResponseSchema,
  TotpStatusResponseSchema,
} from '@homelobby/shared';
import { getUserById } from '../db/index.js';
import { ipOnlyRateLimit } from '../security/rateLimit.js';
import { createAuthPreHandlers, revokeAllUserSessions, revokeOtherUserSessions } from '../security/sessions.js';
import type { TotpCheckResult, TotpService } from '../services/totp/index.js';
import { parsePositiveIntParam, requireSession } from './shared.js';

export const REAUTH_REQUIRED_CODE = 'reauth_required';
const REAUTH_REQUIRED_ERROR = 'Sign in again to change security settings.';
const RECENT_SIGNIN_WINDOW_MS = 15 * 60 * 1000;

function isRecentSignIn(createdAt: string, nowMs: number = Date.now()): boolean {
  const createdMs = Date.parse(createdAt);
  return Number.isFinite(createdMs) && nowMs - createdMs <= RECENT_SIGNIN_WINDOW_MS;
}

export interface TotpRoutesOptions {
  readonly db: Database.Database;
  readonly totp: TotpService;
  readonly sessionSecret: string;
}

function proofFailure(result: Extract<TotpCheckResult, { ok: false }>): { status: number; error: string } {
  if (result.reason === 'locked') {
    return { status: 429, error: 'Too many wrong codes. Please wait a few minutes.' };
  }
  if (result.reason === 'not_enabled') {
    return { status: 409, error: 'Authenticator app is not enabled.' };
  }
  return { status: 401, error: 'That code did not work. Try again.' };
}

export async function registerTotpRoutes(app: FastifyInstance, opts: TotpRoutesOptions): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(opts.db, opts.sessionSecret);
  const mutateLimit = { rateLimit: ipOnlyRateLimit(15, '15 minutes') };

  app.get('/api/account/totp', { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.authSession?.user;
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    reply.header('Cache-Control', 'no-store');
    return TotpStatusResponseSchema.parse(opts.totp.status(user.id));
  });

  app.post(
    '/api/account/totp/setup',
    { preHandler: [requireAuth, requireCsrf], config: mutateLimit },
    async (request, reply) => {
      const session = requireSession(request, reply);
      if (!session) return;
      if (!isRecentSignIn(session.createdAt)) {
        return reply.code(403).send({ code: REAUTH_REQUIRED_CODE, error: REAUTH_REQUIRED_ERROR });
      }
      const { user } = session;
      const result = opts.totp.beginSetup(user.id, user.email ?? user.username);
      if (!result.ok) {
        return reply.code(409).send({ error: 'Authenticator app is already enabled. Disable it first.' });
      }
      reply.header('Cache-Control', 'no-store');
      return TotpSetupResponseSchema.parse({
        otpauthUri: result.otpauthUri,
        secretBase32: result.secretBase32,
      });
    },
  );

  app.post(
    '/api/account/totp/confirm',
    { preHandler: [requireAuth, requireCsrf], config: mutateLimit },
    async (request, reply) => {
      const session = requireSession(request, reply);
      if (!session) return;
      if (!isRecentSignIn(session.createdAt)) {
        return reply.code(403).send({ code: REAUTH_REQUIRED_CODE, error: REAUTH_REQUIRED_ERROR });
      }
      const { user } = session;
      const parsed = TotpConfirmRequestSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Enter the 6-digit code' });
      const result = opts.totp.confirmSetup(user.id, parsed.data.code);
      if (!result.ok) {
        if (result.reason === 'no_pending_setup') {
          return reply.code(409).send({ error: 'Start setup again to get a new key.' });
        }
        const failure = proofFailure({ ok: false, reason: result.reason });
        return reply.code(failure.status).send({ error: failure.error });
      }
      request.log.info({ userId: user.id }, 'Authenticator app enabled');
      reply.header('Cache-Control', 'no-store');
      return RecoveryCodesResponseSchema.parse({ recoveryCodes: result.recoveryCodes });
    },
  );

  app.post(
    '/api/account/totp/disable',
    { preHandler: [requireAuth, requireCsrf], config: mutateLimit },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const parsed = TotpProofRequestSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Enter a code to continue' });
      const check = opts.totp.verify(user.id, parsed.data);
      if (!check.ok) {
        const failure = proofFailure(check);
        return reply.code(failure.status).send({ error: failure.error });
      }
      opts.totp.remove(user.id);
      const revoked = request.authSession
        ? revokeOtherUserSessions(opts.db, user.id, request.authSession.rawToken, opts.sessionSecret)
        : 0;
      request.log.info(
        { userId: user.id, method: check.method, revokedSessions: revoked },
        'Authenticator app disabled',
      );
      return { ok: true };
    },
  );

  app.post(
    '/api/account/totp/recovery-codes',
    { preHandler: [requireAuth, requireCsrf], config: mutateLimit },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const parsed = TotpProofRequestSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Enter a code to continue' });
      const check = opts.totp.verify(user.id, parsed.data);
      if (!check.ok) {
        const failure = proofFailure(check);
        return reply.code(failure.status).send({ error: failure.error });
      }
      request.log.info({ userId: user.id }, 'Recovery codes regenerated');
      reply.header('Cache-Control', 'no-store');
      return RecoveryCodesResponseSchema.parse({
        recoveryCodes: opts.totp.regenerateRecoveryCodes(user.id),
      });
    },
  );

  app.get('/api/admin/users/totp', { preHandler: [requireAuth, requireAdmin] }, async () =>
    TotpAdminListResponseSchema.parse({
      users: opts.totp
        .listEnabledUserIds()
        .map((id) => getUserById(opts.db, id))
        .flatMap((u) => (u ? [{ userId: u.id, username: u.username, role: u.role }] : [])),
    }),
  );

  app.post<{ Params: { id: string } }>(
    '/api/admin/users/:id/totp/reset',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const userId = parsePositiveIntParam(request.params.id);
      if (userId === null) return reply.code(400).send({ error: 'Invalid user ID' });
      const removed = opts.totp.remove(userId);
      const revoked = revokeAllUserSessions(opts.db, userId);
      request.log.info(
        { adminUserId: request.authSession?.user.id, targetUserId: userId, removed, revokedSessions: revoked },
        'Admin reset authenticator app',
      );
      return { ok: true, removed };
    },
  );
}
