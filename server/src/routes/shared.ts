import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthSession } from '../security/sessions.js';
import {
  TrackseerrAccountMissingError,
  TrackseerrAuthRequiredError,
  TrackseerrHttpError,
} from '../providers/trackseerr.js';
import {
  IssueProviderError,
  type IssueProvider,
  type IssueProviderRegistry,
  type ThreadedIssueProvider,
} from '../services/issues/index.js';

/** Parses a digits-only query value; anything else (or absurdly long) is ignored. */
export function parseDigits(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d{1,9}$/.test(raw)) {
    return null;
  }
  return Number.parseInt(raw, 10);
}

export function requireSession(request: FastifyRequest, reply: FastifyReply): AuthSession | null {
  const authSession = request.authSession;
  if (!authSession) {
    reply.code(401).send({ error: 'Authentication required' });
    return null;
  }
  return authSession;
}

export function parsePositiveIntParam(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return null;
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return null;
  }
  return id;
}

export function parseRequestIdParam(raw: unknown): number | null {
  return parsePositiveIntParam(raw);
}

export function errorMessage(err: unknown, fallback = 'Unknown error'): string {
  return err instanceof Error ? err.message : fallback;
}

function isThreaded(provider: IssueProvider): provider is ThreadedIssueProvider {
  return (
    provider.create !== undefined &&
    provider.thread !== undefined &&
    provider.comment !== undefined &&
    provider.setStatus !== undefined
  );
}

/**
 * The registered issue provider for `id`, narrowed to the full thread surface. Throws the same
 * 404 `IssueProviderError` the generic issue routes send for an unknown provider, so a handler's
 * existing catch maps it.
 */
export function threadedIssueProvider(
  registry: IssueProviderRegistry,
  id: string,
): ThreadedIssueProvider {
  const provider = registry.get(id);
  if (!provider || !provider.isConfigured() || !isThreaded(provider)) {
    throw new IssueProviderError(404, 'Unknown issue provider');
  }
  return provider;
}

export function isTrackseerrAuthError(err: unknown): boolean {
  if (err instanceof TrackseerrAuthRequiredError) {
    return true;
  }
  return err instanceof TrackseerrHttpError && (err.status === 401 || err.status === 403);
}

export function handleTrackseerrError(
  err: unknown,
  reply: FastifyReply,
  logWarn: (obj: { readonly err: string }, msg: string) => void,
  context: string,
): FastifyReply {
  if (err instanceof TrackseerrAccountMissingError) {
    return reply.code(409).send({ error: 'trackseerr_account_missing' });
  }
  if (err instanceof TrackseerrAuthRequiredError) {
    return reply.code(403).send({
      error: 'TrackSeerr user authentication required',
      requiresUserAuth: true,
    });
  }
  if (err instanceof Error && err.message.startsWith('Invalid ')) {
    return reply.code(400).send({ error: err.message });
  }
  logWarn({ err: errorMessage(err) }, context);
  return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
}

