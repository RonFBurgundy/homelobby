import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  RequestListScopeSchema,
  type AuthUser,
  type RequestListScope,
} from '@homelobby/shared';
import { recordActivityEvent } from '../db/activityEvents.js';
import type { ImageResponse } from '../providers/media.js';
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

/** Resolves a request list scope query parameter, honouring `'all'` for admins only. */
export function resolveRequestScope(
  rawScope: unknown,
  role: AuthUser['role'],
): RequestListScope {
  const parsed = RequestListScopeSchema.safeParse(rawScope);
  return parsed.success && parsed.data === 'all' && role === 'admin' ? 'all' : 'mine';
}

export const COVER_CACHE_CONTROL = 'private, max-age=86400, stale-while-revalidate=604800';

export function buildCoverEtag(
  cover: Pick<ImageResponse, 'buffer' | 'etag' | 'lastModified'>,
): string {
  const len = cover.buffer.byteLength;
  const parts: string[] = [String(len)];
  if (cover.etag) parts.push(cover.etag);
  if (cover.lastModified) parts.push(cover.lastModified);
  if (parts.length === 1) {
    return `W/"${len}"`;
  }
  const digest = createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16);
  return `W/"${len}-${digest}"`;
}

function stripWeakPrefix(tag: string): string {
  return tag.startsWith('W/') || tag.startsWith('w/') ? tag.slice(2) : tag;
}

function matchesIfNoneMatch(headerValue: string | string[] | undefined, etag: string): boolean {
  if (!headerValue) return false;
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  const target = stripWeakPrefix(etag);
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (candidate === '*') return true;
    if (candidate.length > 0 && stripWeakPrefix(candidate) === target) {
      return true;
    }
  }
  return false;
}

/** Sends a proxied cover image with long private caching, weak ETag, and 304 revalidation. */
export function sendCoverResponse(
  request: FastifyRequest,
  reply: FastifyReply,
  cover: ImageResponse,
): FastifyReply {
  const etag = buildCoverEtag(cover);
  reply.header('Cache-Control', COVER_CACHE_CONTROL).header('ETag', etag);
  if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
    return reply.code(304).send();
  }
  return reply.code(200).header('Content-Type', cover.contentType).send(cover.buffer);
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

const MAX_DOWNLOAD_TITLE_LENGTH = 240;

function stripFileExtension(filename: string): string {
  const trimmed = filename.trim();
  const dotIndex = trimmed.lastIndexOf('.');
  return dotIndex > 0 ? trimmed.slice(0, dotIndex) : trimmed;
}

/** Resolves a display-only download title from the query param or falls back to the filename stem. */
export function resolveDownloadTitle(rawTitle: unknown, fallbackFilename: string): string {
  const fromQuery =
    typeof rawTitle === 'string' ? rawTitle.trim().slice(0, MAX_DOWNLOAD_TITLE_LENGTH) : '';
  if (fromQuery.length > 0) {
    return fromQuery;
  }
  const fromFile = stripFileExtension(fallbackFilename).slice(0, MAX_DOWNLOAD_TITLE_LENGTH);
  return fromFile.length > 0 ? fromFile : 'Untitled';
}

/** Records a download activity event without ever failing the download response. */
export function safeRecordDownloadActivity(
  db: Database.Database,
  request: FastifyRequest,
  params: {
    readonly userId: number;
    readonly serviceSlug: string;
    readonly mediaType: 'audiobook' | 'comic' | 'podcast';
    readonly itemId: string;
    readonly rawTitle: unknown;
    readonly fallbackFilename: string;
    readonly subtitle?: string | null;
  },
): void {
  try {
    recordActivityEvent(db, {
      userId: params.userId,
      kind: 'downloaded',
      serviceSlug: params.serviceSlug,
      mediaType: params.mediaType,
      itemId: params.itemId,
      title: resolveDownloadTitle(params.rawTitle, params.fallbackFilename),
      subtitle: params.subtitle ?? null,
    });
  } catch (err) {
    request.log.warn({ err: errorMessage(err) }, 'Failed to record download activity');
  }
}

