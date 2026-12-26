import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';

import { requestCookieSecurity } from './cookieOptions.js';
import type { AuthUser, UserRole } from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { MFA_SETUP_REQUIRED_CODE } from '@homelobby/shared';
import { USER_SUBJECT_SQL } from '../db/index.js';
import { adminMfaSetupRequired } from './mfaPolicy.js';

export const SESSION_COOKIE_NAME = 'homelobby_session';
export const CSRF_HEADER_NAME = 'x-csrf-token';
export const LAST_SEEN_WRITE_INTERVAL_MS = 60_000;

export interface AuthSession {
  readonly user: AuthUser;
  readonly csrfToken: string;
  readonly rawToken: string;
  readonly createdAt: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authSession?: AuthSession;
  }
}

export interface CreateSessionParams {
  readonly userId: number;
  readonly ttlDays: number;
  readonly userAgent?: string;
  readonly ipAddress?: string;
  readonly sessionSecret?: string;
}

export interface CreatedSession {
  readonly rawToken: string;
  readonly csrfToken: string;
  readonly expiresAt: string;
}

export interface SessionRecord {
  readonly user: AuthUser;
  readonly csrfToken: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly tokenHash: string;
}

interface SessionJoinRow {
  readonly token_hash: string;
  readonly csrf_token: string;
  readonly created_at: string;
  readonly expires_at: string;
  readonly last_seen_at: string | null;
  readonly user_id: number;
  readonly plex_user_id: string | null;
  readonly email_verified: number;
  readonly auth_provider: string;
  readonly username: string;
  readonly email: string | null;
  readonly thumb: string | null;
  readonly role: UserRole;
  readonly subject: string | null;
}

function hashSessionToken(rawToken: string, sessionSecret = ''): string {
  if (sessionSecret.length > 0) {
    return createHmac('sha256', sessionSecret).update(rawToken, 'utf8').digest('hex');
  }
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function createSession(
  db: Database.Database,
  params: CreateSessionParams,
  sessionSecret?: string,
): CreatedSession {
  const rawToken = randomBytes(32).toString('hex');
  const secret = sessionSecret ?? params.sessionSecret ?? '';
  const tokenHash = hashSessionToken(rawToken, secret);
  const csrfToken = randomBytes(32).toString('hex');
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + params.ttlDays * 86_400_000).toISOString();

  db.prepare<
    [string, number, string, string, string, string, string | null, string | null]
  >(
    `
    INSERT INTO sessions (
      token_hash,
      user_id,
      csrf_token,
      expires_at,
      created_at,
      last_seen_at,
      user_agent,
      ip_address
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
  ).run(
    tokenHash,
    params.userId,
    csrfToken,
    expiresAt,
    createdAt,
    createdAt,
    params.userAgent ?? null,
    params.ipAddress ?? null,
  );

  return { rawToken, csrfToken, expiresAt };
}

export function getSessionByToken(
  db: Database.Database,
  rawToken: string,
  now: Date = new Date(),
  sessionSecret = '',
): SessionRecord | null {
  if (!rawToken) {
    return null;
  }

  const tokenHash = hashSessionToken(rawToken, sessionSecret);
  const row = db
    .prepare<[string], SessionJoinRow>(
      `
      SELECT
        s.token_hash,
        s.csrf_token,
        s.created_at,
        s.expires_at,
        s.last_seen_at,
        u.id AS user_id,
        u.plex_user_id,
        u.auth_provider,
        u.username,
        u.email,
        u.email_verified,
        u.thumb,
        u.role,
        ${USER_SUBJECT_SQL} AS subject
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
      `,
    )
    .get(tokenHash);

  if (!row) {
    return null;
  }

  const nowMs = now.getTime();
  if (new Date(row.expires_at).getTime() <= nowMs) {
    db.prepare<[string]>('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  const lastSeenMs = row.last_seen_at ? Date.parse(row.last_seen_at) : Number.NaN;
  if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs >= LAST_SEEN_WRITE_INTERVAL_MS) {
    db.prepare<[string, string]>('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(
      now.toISOString(),
      tokenHash,
    );
  }

  return {
    user: {
      id: row.user_id,
      plexUserId: row.plex_user_id,
      authProvider: row.auth_provider,
      username: row.username,
      email: row.email,
      emailVerified: row.email_verified === 1,
      thumb: row.thumb,
      role: row.role,
      subject: row.subject,
    },
    csrfToken: row.csrf_token,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    tokenHash: row.token_hash,
  };
}

/**
 * User id behind a valid, unexpired session token, or null. Read-only: it neither refreshes
 * `last_seen_at` nor deletes expired rows, so it is safe to call before authentication runs.
 */
export function peekSessionUserId(
  db: Database.Database,
  rawToken: string,
  sessionSecret = '',
  now: Date = new Date(),
): number | null {
  if (!rawToken) {
    return null;
  }
  const row = db
    .prepare<[string], { readonly user_id: number; readonly expires_at: string }>(
      'SELECT user_id, expires_at FROM sessions WHERE token_hash = ?',
    )
    .get(hashSessionToken(rawToken, sessionSecret));
  if (!row || new Date(row.expires_at).getTime() <= now.getTime()) {
    return null;
  }
  return row.user_id;
}

export function revokeSession(
  db: Database.Database,
  rawToken: string,
  sessionSecret = '',
): boolean {
  if (!rawToken) {
    return false;
  }
  const result = db
    .prepare<[string]>('DELETE FROM sessions WHERE token_hash = ?')
    .run(hashSessionToken(rawToken, sessionSecret));
  return result.changes > 0;
}

export function revokeAllUserSessions(db: Database.Database, userId: number): number {
  const result = db.prepare<[number]>('DELETE FROM sessions WHERE user_id = ?').run(userId);
  return result.changes;
}

/** Revokes every session of a user except the one whose raw token is given. */
export function revokeOtherUserSessions(
  db: Database.Database,
  userId: number,
  currentRawToken: string,
  sessionSecret = '',
): number {
  const result = db
    .prepare<[number, string]>('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
    .run(userId, hashSessionToken(currentRawToken, sessionSecret));
  return result.changes;
}

export function pruneExpiredSessions(db: Database.Database, now: Date = new Date()): number {
  const result = db
    .prepare<[string]>('DELETE FROM sessions WHERE expires_at <= ?')
    .run(now.toISOString());
  return result.changes;
}

export function verifyCsrfToken(expected: string, provided: string | undefined): boolean {
  if (!expected || !provided) {
    return false;
  }
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function setSessionCookie(
  request: FastifyRequest,
  reply: FastifyReply,
  rawToken: string,
  config: AppConfig,
): void {
  const { secure, domain } = requestCookieSecurity(request, config);
  reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    ...(domain ? { domain } : {}),
    maxAge: config.sessionTtlDays * 86_400,
  });
}

export function clearSessionCookie(
  request: FastifyRequest,
  reply: FastifyReply,
  config: AppConfig,
): void {
  const { secure, domain } = requestCookieSecurity(request, config);
  reply.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    ...(domain ? { domain } : {}),
  });
}

function authenticateRequest(
  db: Database.Database,
  request: FastifyRequest,
  reply: FastifyReply,
  sessionSecret = '',
): AuthSession | null {
  const rawToken = request.cookies[SESSION_COOKIE_NAME];
  if (typeof rawToken !== 'string' || rawToken.length === 0) {
    void reply.code(401).send({ error: 'Authentication required' });
    return null;
  }

  const session = getSessionByToken(db, rawToken, new Date(), sessionSecret);
  if (!session) {
    void reply.code(401).send({ error: 'Authentication required' });
    return null;
  }

  const authSession: AuthSession = {
    user: session.user,
    csrfToken: session.csrfToken,
    rawToken,
    createdAt: session.createdAt,
  };
  request.authSession = authSession;
  return authSession;
}

export interface AuthPreHandlers {
  readonly requireAuth: preHandlerHookHandler;
  readonly requireAdmin: preHandlerHookHandler;
  readonly requireCsrf: preHandlerHookHandler;
}

export function createAuthPreHandlers(
  db: Database.Database,
  sessionSecret = '',
): AuthPreHandlers {
  const requireAuth: preHandlerHookHandler = async (request, reply) => {
    const session = authenticateRequest(db, request, reply, sessionSecret);
    if (!session) {
      return reply;
    }
  };

  const requireAdmin: preHandlerHookHandler = async (request, reply) => {
    const session = request.authSession ?? authenticateRequest(db, request, reply, sessionSecret);
    if (!session) {
      return reply;
    }
    if (session.user.role !== 'admin') {
      return reply.code(403).send({ error: 'Admin access required' });
    }
    if (adminMfaSetupRequired(db, session.user)) {
      return reply.code(403).send({
        error: 'Set up an authenticator app to use admin features.',
        code: MFA_SETUP_REQUIRED_CODE,
      });
    }
  };

  const requireCsrf: preHandlerHookHandler = async (request, reply) => {
    if (!request.authSession) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    const headerValue = request.headers[CSRF_HEADER_NAME];
    const provided = typeof headerValue === 'string' ? headerValue : undefined;
    if (!verifyCsrfToken(request.authSession.csrfToken, provided)) {
      return reply.code(403).send({ error: 'Invalid CSRF token' });
    }
  };

  return {
    requireAuth,
    requireAdmin,
    requireCsrf,
  };
}
