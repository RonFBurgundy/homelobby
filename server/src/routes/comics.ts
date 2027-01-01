import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  ComicExternalIdSchema,
  ComicSeriesDetailResponseSchema,
  ComicSourceIdSchema,
  ComicsResponseSchema,
  RecentComicsResponseSchema,
  type ComicLibrary,
  type ComicSeries,
} from '@homelobby/shared';
import type { ComicSource, ComicSourceRegistry } from '../services/comics/index.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { contentDisposition } from '../providers/media.js';
import { MEDIA_ART_RATE_LIMIT } from '../security/rateLimit.js';
import { errorMessage, requireSession, safeRecordDownloadActivity, sendCoverResponse } from './shared.js';

const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 100;
const DEFAULT_BOOK_LIMIT = 50;
const MAX_BOOK_LIMIT = 100;
const MAX_PAGE = 10_000;
const MAX_OFFSET = 100_000;
/** `<sourceId>:<libraryId>`, the single query value that selects one library of one source. */
const LIBRARY_FILTER = /^([a-z][a-z0-9-]{0,39}):([A-Za-z0-9_-]{1,128})$/;

export interface ComicsRoutesOptions {
  readonly db: Database.Database;
  readonly sources: ComicSourceRegistry;
  readonly sessionSecret?: string;
}

function parseBoundedInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min) return fallback;
  return Math.min(parsed, max);
}

export async function registerComicsRoutes(
  app: FastifyInstance,
  opts: ComicsRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  function resolveSource(
    sourceIdRaw: string,
    seriesIdRaw: string,
  ): { source: ComicSource; seriesId: string } | null {
    const sourceId = ComicSourceIdSchema.safeParse(sourceIdRaw);
    const seriesId = ComicExternalIdSchema.safeParse(seriesIdRaw);
    if (!sourceId.success || !seriesId.success) return null;
    const source = opts.sources.get(sourceId.data);
    if (!source || !source.isAvailable()) return null;
    return { source, seriesId: seriesId.data };
  }

  app.get<{ Querystring: { q?: string; page?: string; limit?: string; library?: string } }>(
    '/api/comics',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const q = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';
      const page = parseBoundedInt(request.query.page, 0, 0, MAX_PAGE);
      const limit = parseBoundedInt(request.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
      const filter =
        typeof request.query.library === 'string' ? LIBRARY_FILTER.exec(request.query.library) : null;
      if (typeof request.query.library === 'string' && request.query.library !== '' && !filter) {
        return reply.code(400).send({ error: 'Invalid library filter' });
      }
      const available = opts.sources.list().filter((source) => source.isAvailable());
      if (available.length === 0) {
        return ComicsResponseSchema.parse({ configured: false, items: [], hasMore: false, libraries: [] });
      }

      const libraries: ComicLibrary[] = [];
      for (const source of available) {
        try {
          libraries.push(...(await source.listLibraries()));
        } catch (err) {
          request.log.warn(
            { sourceId: source.sourceId, err: errorMessage(err) },
            'Failed to list comic libraries from source',
          );
        }
      }

      const filterSourceId = filter?.[1] ?? null;
      const filterLibraryId = filter?.[2] ?? null;
      const targets = filterSourceId
        ? available.filter((source) => source.sourceId === filterSourceId)
        : available;
      const items: ComicSeries[] = [];
      let hasMore = false;
      let failures = 0;
      for (const source of targets) {
        try {
          const result = await source.list({ q, libraryId: filterLibraryId, page, limit });
          items.push(...result.items);
          hasMore = hasMore || result.hasMore;
        } catch (err) {
          failures += 1;
          request.log.warn(
            { sourceId: source.sourceId, err: errorMessage(err) },
            'Failed to list comics from source',
          );
        }
      }
      if (targets.length > 0 && failures === targets.length) {
        return reply.code(502).send({ error: 'Unable to reach the comics library' });
      }
      items.sort((a, b) => a.title.localeCompare(b.title));
      return ComicsResponseSchema.parse({ configured: true, items, hasMore, libraries });
    },
  );

  app.get<{ Querystring: { limit?: string } }>(
    '/api/comics/recent',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const limit = parseBoundedInt(request.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
      const available = opts.sources.list().filter((source) => source.isAvailable());
      if (available.length === 0) {
        return RecentComicsResponseSchema.parse({ configured: false, items: [] });
      }
      const items: ComicSeries[] = [];
      let failures = 0;
      for (const source of available) {
        try {
          items.push(...(await source.recent(limit)));
        } catch (err) {
          failures += 1;
          request.log.warn(
            { sourceId: source.sourceId, err: errorMessage(err) },
            'Failed to list recent comics from source',
          );
        }
      }
      if (failures === available.length) {
        return reply.code(502).send({ error: 'Unable to reach the comics library' });
      }
      items.sort((a, b) => {
        const ta = a.createdAt ? Date.parse(a.createdAt) : Number.NEGATIVE_INFINITY;
        const tb = b.createdAt ? Date.parse(b.createdAt) : Number.NEGATIVE_INFINITY;
        const va = Number.isFinite(ta) ? ta : Number.NEGATIVE_INFINITY;
        const vb = Number.isFinite(tb) ? tb : Number.NEGATIVE_INFINITY;
        if (vb !== va) return vb - va;
        return a.title.localeCompare(b.title);
      });
      return RecentComicsResponseSchema.parse({
        configured: true,
        items: items.slice(0, limit),
      });
    },
  );

  app.get<{
    Params: { sourceId: string; seriesId: string };
    Querystring: { offset?: string; limit?: string };
  }>(
    '/api/comics/:sourceId/:seriesId',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const resolved = resolveSource(request.params.sourceId, request.params.seriesId);
      if (!resolved) return reply.code(404).send({ error: 'Series not found' });
      const offset = parseBoundedInt(request.query.offset, 0, 0, MAX_OFFSET);
      const limit = parseBoundedInt(request.query.limit, DEFAULT_BOOK_LIMIT, 1, MAX_BOOK_LIMIT);
      try {
        const detail = await resolved.source.get(resolved.seriesId, { offset, limit });
        if (!detail) return reply.code(404).send({ error: 'Series not found' });
        return ComicSeriesDetailResponseSchema.parse(detail);
      } catch (err) {
        request.log.warn(
          { sourceId: resolved.source.sourceId, seriesId: resolved.seriesId, err: errorMessage(err) },
          'Failed to fetch comic series',
        );
        return reply.code(502).send({ error: 'Unable to reach the comics library' });
      }
    },
  );

  app.get<{ Params: { sourceId: string; seriesId: string } }>(
    '/api/comics/:sourceId/:seriesId/cover',
    { preHandler: [requireAuth], config: { rateLimit: MEDIA_ART_RATE_LIMIT } },
    async (request, reply) => {
      const resolved = resolveSource(request.params.sourceId, request.params.seriesId);
      if (!resolved) return reply.code(404).send({ error: 'Cover not found' });
      try {
        const cover = await resolved.source.fetchSeriesCover(resolved.seriesId);
        if (!cover) return reply.code(404).send({ error: 'Cover not found' });
        return sendCoverResponse(request, reply, cover);
      } catch (err) {
        request.log.warn(
          { sourceId: resolved.source.sourceId, seriesId: resolved.seriesId, err: errorMessage(err) },
          'Failed to proxy comic series cover',
        );
        return reply.code(502).send({ error: 'Unable to load cover' });
      }
    },
  );

  app.get<{ Params: { sourceId: string; seriesId: string; bookId: string } }>(
    '/api/comics/:sourceId/:seriesId/books/:bookId/cover',
    { preHandler: [requireAuth], config: { rateLimit: MEDIA_ART_RATE_LIMIT } },
    async (request, reply) => {
      const resolved = resolveSource(request.params.sourceId, request.params.seriesId);
      const bookId = ComicExternalIdSchema.safeParse(request.params.bookId);
      if (!resolved || !bookId.success) return reply.code(404).send({ error: 'Cover not found' });
      try {
        const cover = await resolved.source.fetchBookCover(resolved.seriesId, bookId.data);
        if (!cover) return reply.code(404).send({ error: 'Cover not found' });
        return sendCoverResponse(request, reply, cover);
      } catch (err) {
        request.log.warn(
          {
            sourceId: resolved.source.sourceId,
            seriesId: resolved.seriesId,
            bookId: bookId.data,
            err: errorMessage(err),
          },
          'Failed to proxy comic book cover',
        );
        return reply.code(502).send({ error: 'Unable to load cover' });
      }
    },
  );

  app.get<{
    Params: { sourceId: string; seriesId: string; bookId: string };
    Querystring: { title?: string };
  }>(
    '/api/comics/:sourceId/:seriesId/books/:bookId/download',
    {
      preHandler: [requireAuth],
      compress: false,
      config: { rateLimit: { max: 15, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const resolved = resolveSource(request.params.sourceId, request.params.seriesId);
      const bookId = ComicExternalIdSchema.safeParse(request.params.bookId);
      if (!resolved || !bookId.success) {
        return reply.code(404).send({ error: 'Book not found' });
      }

      const controller = new AbortController();
      const onClientClose = (): void => {
        if (!reply.raw.writableFinished) controller.abort();
      };
      request.raw.once('close', onClientClose);

      try {
        const payload = await resolved.source.fetchBookDownload(resolved.seriesId, bookId.data, {
          signal: controller.signal,
        });
        if (!payload) {
          request.raw.off('close', onClientClose);
          return reply.code(404).send({ error: 'Book not found' });
        }

        safeRecordDownloadActivity(opts.db, request, {
          userId: authSession.user.id,
          serviceSlug: resolved.source.sourceId,
          mediaType: 'comic',
          itemId: bookId.data,
          rawTitle: request.query.title,
          fallbackFilename: payload.filename,
        });

        const contentType =
          payload.response.headers.get('content-type')?.split(';')[0]?.trim() ||
          'application/octet-stream';
        const contentLength = payload.response.headers.get('content-length');

        reply
          .code(200)
          .header('Content-Type', contentType)
          .header('Content-Disposition', contentDisposition(payload.filename, 'comic'))
          .header('Cache-Control', 'private, no-store');
        if (contentLength && /^\d+$/.test(contentLength)) {
          reply.header('Content-Length', contentLength);
        }

        if (payload.body) {
          const nodeStream = Readable.fromWeb(payload.body as unknown as NodeReadableStream<Uint8Array>);
          nodeStream.on('error', (streamErr) => {
            request.log.warn(
              {
                sourceId: resolved.source.sourceId,
                seriesId: resolved.seriesId,
                bookId: bookId.data,
                err: errorMessage(streamErr),
              },
              'Comic book download stream aborted',
            );
          });
          return reply.send(nodeStream);
        }

        request.raw.off('close', onClientClose);
        return reply.send(Buffer.from(await payload.response.arrayBuffer()));
      } catch (err) {
        request.raw.off('close', onClientClose);
        request.log.warn(
          {
            sourceId: resolved.source.sourceId,
            seriesId: resolved.seriesId,
            bookId: bookId.data,
            err: errorMessage(err),
          },
          'Failed to download comic book',
        );
        return reply.code(502).send({ error: 'Unable to download the book' });
      }
    },
  );
}
