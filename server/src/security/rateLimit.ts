import type Database from 'better-sqlite3';
import type { FastifyRequest } from 'fastify';
import { peekSessionUserId, SESSION_COOKIE_NAME } from './sessions.js';

/** Requests per minute for a request carrying a valid session, counted per user. */
export const SIGNED_IN_MAX = 600;
/** Requests per minute for everyone else, counted per client IP. */
export const SIGNED_OUT_MAX = 120;

/** Per-route cap for cover/art proxy routes: generous for grids, but not unbounded. */
export const MEDIA_ART_RATE_LIMIT = { max: 2000, timeWindow: '1 minute' } as const;

export interface RateLimitRouteOptions {
  readonly max: number;
  readonly timeWindow: string;
  readonly keyGenerator: (request: FastifyRequest) => string;
}

function ipKey(request: FastifyRequest): string {
  return `ip:${request.ip}`;
}

/** Route option for routes that must always count by client IP, even for signed-in users. */
export function ipOnlyRateLimit(max: number, timeWindow: string): RateLimitRouteOptions {
  return { max, timeWindow, keyGenerator: ipKey };
}

/**
 * Returns true for non-API GET/HEAD requests (SPA shell, static assets) so page loads and
 * static files never consume the API rate-limit budget.
 */
export function isRateLimitExempt(request: FastifyRequest): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return false;
  }
  const qIdx = request.url.indexOf('?');
  const path = qIdx === -1 ? request.url : request.url.slice(0, qIdx);
  return path !== '/api' && !path.startsWith('/api/');
}

/**
 * Global `@fastify/rate-limit` options: a valid session counts against its user, anything else
 * (no cookie, forged, expired or revoked) against the client IP. Non-API GET/HEAD (SPA shell,
 * static assets) is exempt. Routes that set their own `max` keep it and inherit the same key.
 */
export function createRateLimitOptions(db: Database.Database, sessionSecret: string) {
  // One session lookup per request, shared by `max` and `keyGenerator`.
  const resolved = new WeakMap<FastifyRequest, number | null>();

  const userIdFor = (request: FastifyRequest): number | null => {
    if (resolved.has(request)) {
      return resolved.get(request) ?? null;
    }
    const token = request.cookies?.[SESSION_COOKIE_NAME];
    const userId =
      typeof token === 'string' && token.length > 0
        ? peekSessionUserId(db, token, sessionSecret)
        : null;
    resolved.set(request, userId);
    return userId;
  };

  return {
    max: (request: FastifyRequest): number =>
      userIdFor(request) === null ? SIGNED_OUT_MAX : SIGNED_IN_MAX,
    timeWindow: '1 minute',
    allowList: (request: FastifyRequest): boolean => isRateLimitExempt(request),
    keyGenerator: (request: FastifyRequest): string => {
      const userId = userIdFor(request);
      return userId === null ? ipKey(request) : `user:${userId}`;
    },
    errorResponseBuilder: (
      _request: FastifyRequest,
      context: { readonly statusCode: number; readonly ttl: number },
    ): Error => {
      const seconds = Math.max(1, Math.ceil(context.ttl / 1000));
      const unit = seconds === 1 ? 'second' : 'seconds';
      // The app error handler turns this into `{ error: message }` with this status code.
      return Object.assign(new Error(`Too many requests. Try again in ${seconds} ${unit}.`), {
        statusCode: context.statusCode,
      });
    },
  };
}
