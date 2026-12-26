import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  BookActivityResponseSchema,
  BookBookmarkSchema,
  BookCollectionKindSchema,
  BookCollectionsResponseSchema,
  BookFeedSchema,
  BookFormatSchema,
  BooksListResponseSchema,
  CreateEreaderDeviceRequestSchema,
  EreaderDeviceSchema,
  EreaderSettingsResponseSchema,
  SendBookToEreaderRequestSchema,
  SendBookToEreaderResponseSchema,
  UpdateEreaderDeviceRequestSchema,
  UpsertBookBookmarkRequestSchema,
} from '@homelobby/shared';
import {
  createEreaderDevice,
  deleteEreaderDevice,
  getBookActivityForUser,
  getEreaderDeviceForUser,
  listEreaderDevicesForUser,
  recordBookDownload,
  removeBookBookmark,
  updateEreaderDevice,
  upsertBookBookmark,
} from '../db/books.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { EbookLibrarySource, EbookLibrarySourceRegistry } from '../services/bookLibrary/types.js';
import type { LibraryIndexService } from '../services/libraryIndex/service.js';
import type { IndexedSeriesEntry } from '../services/libraryIndex/store.js';
import type { SmtpMailer } from '../services/smtpClient.js';
import { contentDisposition } from '../providers/media.js';
import { MEDIA_ART_RATE_LIMIT } from '../security/rateLimit.js';
import { isNoCacheRequest } from '../lib/swrCache.js';
import { createUpstreamCaches, type UpstreamCaches } from '../lib/upstreamCaches.js';
import { errorMessage, parsePositiveIntParam, requireSession, sendCoverResponse } from './shared.js';

const CoverSizeQuerySchema = z.object({
  size: z.enum(['thumb', 'full']).default('full'),
});

export interface BooksRoutesOptions {
  readonly db: Database.Database;
  readonly sources: EbookLibrarySourceRegistry;
  readonly libraryIndex: LibraryIndexService;
  readonly smtpMailer?: SmtpMailer;
  readonly sessionSecret?: string;
  readonly caches?: Pick<UpstreamCaches, 'booksList' | 'booksCollections'>;
}

function resolveBookSeries(
  existingName: string | null | undefined,
  existingPosition: number | null | undefined,
  indexed: IndexedSeriesEntry | undefined,
): {
  readonly seriesName: string | null | undefined;
  readonly seriesPosition: number | null | undefined;
} {
  const seriesName =
    existingName !== undefined && existingName !== null && existingName.trim().length > 0
      ? existingName
      : (indexed?.name ?? existingName);
  const seriesPosition =
    typeof existingPosition === 'number' && Number.isFinite(existingPosition)
      ? existingPosition
      : (indexed?.position ?? existingPosition);
  return { seriesName, seriesPosition };
}

export async function registerBooksRoutes(
  app: FastifyInstance,
  opts: BooksRoutesOptions,
): Promise<void> {
  const { requireAuth, requireCsrf } = createAuthPreHandlers(opts.db, opts.sessionSecret);
  const caches = opts.caches ?? createUpstreamCaches({ logger: app.log });
  const booksListCache = caches.booksList;
  const booksCollectionsCache = caches.booksCollections;

  app.get(
    '/api/books/activity',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      return BookActivityResponseSchema.parse(
        getBookActivityForUser(opts.db, authSession.user.id),
      );
    },
  );

  app.post(
    '/api/books/bookmarks',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const parsed = UpsertBookBookmarkRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid bookmark payload' });
      }
      const bookmark = upsertBookBookmark(opts.db, authSession.user.id, parsed.data);
      return reply.code(201).send({
        bookmark: BookBookmarkSchema.parse(bookmark),
      });
    },
  );

  app.delete<{ Params: { bookId: string } }>(
    '/api/books/bookmarks/:bookId',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const bookId = parsePositiveIntParam(request.params.bookId);
      if (bookId === null) {
        return reply.code(400).send({ error: 'Invalid book ID' });
      }
      removeBookBookmark(opts.db, authSession.user.id, bookId);
      return reply.code(200).send({ ok: true });
    },
  );

  app.get(
    '/api/books/ereaders',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const devices = listEreaderDevicesForUser(opts.db, authSession.user.id);
      return EreaderSettingsResponseSchema.parse({
        smtpConfigured: Boolean(opts.smtpMailer?.isConfigured),
        devices,
      });
    },
  );

  app.post(
    '/api/books/ereaders',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const parsed = CreateEreaderDeviceRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid e-reader device payload' });
      }
      try {
        const device = createEreaderDevice(opts.db, authSession.user.id, parsed.data);
        return reply.code(201).send({
          device: EreaderDeviceSchema.parse(device),
        });
      } catch (err) {
        const message = errorMessage(err, 'Unable to save e-reader device');
        if (message.includes('Maximum of 10')) {
          return reply.code(400).send({ error: message });
        }
        throw err;
      }
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/books/ereaders/:id',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const deviceId = parsePositiveIntParam(request.params.id);
      if (deviceId === null) {
        return reply.code(400).send({ error: 'Invalid device ID' });
      }
      const parsed = UpdateEreaderDeviceRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid e-reader device payload' });
      }
      const updated = updateEreaderDevice(opts.db, authSession.user.id, deviceId, parsed.data);
      if (!updated) {
        return reply.code(404).send({ error: 'E-reader device not found' });
      }
      request.log.info(
        { userId: authSession.user.id, deviceId, isDefault: updated.isDefault },
        'Updated e-reader device',
      );
      const devices = listEreaderDevicesForUser(opts.db, authSession.user.id);
      return reply.code(200).send(
        EreaderSettingsResponseSchema.parse({
          smtpConfigured: Boolean(opts.smtpMailer?.isConfigured),
          devices,
        }),
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/books/ereaders/:id',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const deviceId = parsePositiveIntParam(request.params.id);
      if (deviceId === null) {
        return reply.code(400).send({ error: 'Invalid device ID' });
      }
      const deleted = deleteEreaderDevice(opts.db, authSession.user.id, deviceId);
      if (!deleted) {
        return reply.code(404).send({ error: 'E-reader device not found' });
      }
      return reply.code(200).send({ ok: true });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/books/:id/send',
    {
      preHandler: [requireAuth, requireCsrf],
      config: {
        rateLimit: { max: 15, timeWindow: '15 minutes' },
      },
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      if (!opts.smtpMailer?.isConfigured) {
        return reply.code(503).send({ error: 'Email delivery is not configured on this server' });
      }

      const bookId = parsePositiveIntParam(request.params.id);
      if (bookId === null) {
        return reply.code(400).send({ error: 'Invalid book ID' });
      }

      const parsed = SendBookToEreaderRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid send-to-ereader payload' });
      }

      const device =
        parsed.data.deviceId !== undefined
          ? getEreaderDeviceForUser(opts.db, authSession.user.id, parsed.data.deviceId)
          : (listEreaderDevicesForUser(opts.db, authSession.user.id)[0] ?? null);

      if (!device) {
        if (parsed.data.deviceId !== undefined) {
          return reply.code(404).send({ error: 'E-reader device not found' });
        }
        return reply.code(400).send({ error: 'No e-reader device configured' });
      }

      const source = opts.sources.active();
      let payload: Awaited<ReturnType<EbookLibrarySource['fetchDownload']>> = null;
      try {
        payload = source ? await source.fetchDownload(bookId, parsed.data.format) : null;
      } catch (err) {
        request.log.warn(
          {
            source: source?.label,
            bookId,
            format: parsed.data.format,
            err: errorMessage(err),
          },
          'Failed to fetch book from the ebook library for e-reader delivery',
        );
        return reply.code(502).send({ error: 'Unable to fetch book from the ebook library' });
      }

      if (!payload) {
        return reply.code(404).send({ error: 'Book file not found' });
      }

      // Mail content comes only from server-side data; the client-supplied title/authors are ignored.
      const bookTitle = payload.filename.replace(/\.[^./\\]{1,8}$/, '') || payload.filename;
      const subject = `Send to e-Reader: ${bookTitle}`;
      const text = `Attached is "${bookTitle}" (${parsed.data.format.toUpperCase()}) sent from Home Lobby.`;

      try {
        await opts.smtpMailer.sendBookAttachment({
          to: device.email,
          subject,
          text,
          filename: payload.filename,
          contentType: payload.contentType,
          buffer: payload.buffer,
        });
      } catch (err) {
        request.log.warn(
          { bookId, format: parsed.data.format, err: errorMessage(err) },
          'Failed to send book to e-reader via SMTP',
        );
        return reply.code(502).send({ error: 'Unable to send book via email' });
      }

      recordBookDownload(opts.db, {
        userId: authSession.user.id,
        bookId,
        title: parsed.data.title.length > 0 ? parsed.data.title : bookTitle,
        authors: parsed.data.authors,
        format: parsed.data.format,
      });

      return reply.code(200).send(
        SendBookToEreaderResponseSchema.parse({
          ok: true,
          sentTo: device.email,
          deviceLabel: device.label,
          format: parsed.data.format,
        }),
      );
    },
  );

  app.get<{ Querystring: { feed?: string; q?: string; offset?: string } }>(
    '/api/books',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const feedParsed = BookFeedSchema.safeParse(request.query.feed ?? 'new');
      const feed = feedParsed.success ? feedParsed.data : 'new';
      const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';
      const rawOffset =
        typeof request.query.offset === 'string' && /^\d+$/.test(request.query.offset)
          ? Number.parseInt(request.query.offset, 10)
          : 0;
      const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

      const source = opts.sources.active();
      const loadBooks = async () => {
        const result = source
          ? await source.listBooks({ feed, query, offset })
          : {
              configured: false,
              feed,
              query,
              books: [],
              hasMore: false,
              nextOffset: null,
            };
        const formats = opts.libraryIndex.lookup(
          result.books.map((b) => ({ title: b.title, authors: b.authors })),
        );
        const seriesById =
          result.books.length > 0 && source
            ? opts.libraryIndex.seriesByExternalId(source.sourceId)
            : new Map<string, IndexedSeriesEntry>();
        const books = result.books.map((book, i) => {
          const { seriesName, seriesPosition } = resolveBookSeries(
            book.seriesName,
            book.seriesPosition,
            seriesById.get(String(book.id)),
          );
          return {
            ...book,
            ...(seriesName !== undefined ? { seriesName } : {}),
            ...(seriesPosition !== undefined ? { seriesPosition } : {}),
            hasAudiobook: (formats.itemResults[i] ?? []).includes('audiobook'),
            libraryMatches: (formats.itemMatches[i] ?? []).filter((m) => m.format !== 'ebook'),
          };
        });
        return BooksListResponseSchema.parse({ ...result, books });
      };

      try {
        if (source && offset === 0 && query === '') {
          const bypass = isNoCacheRequest(request.headers['cache-control']);
          return await booksListCache.get(`${source.sourceId}:${feed}`, loadBooks, { bypass });
        }
        return await loadBooks();
      } catch (err) {
        request.log.warn(
          { source: source?.label, err: errorMessage(err) },
          'Failed to fetch ebook library books',
        );
        return reply.code(502).send({ error: 'Unable to reach the ebook library' });
      }
    },
  );

  app.get(
    '/api/books/collections',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const source = opts.sources.active();
      try {
        if (!source?.listCollections) {
          return BookCollectionsResponseSchema.parse({ configured: false, shelves: [], series: [] });
        }
        const listCollections = source.listCollections.bind(source);
        const bypass = isNoCacheRequest(request.headers['cache-control']);
        return await booksCollectionsCache.get(
          source.sourceId,
          async () => BookCollectionsResponseSchema.parse(await listCollections()),
          { bypass },
        );
      } catch (err) {
        request.log.warn(
          { source: source?.label, err: errorMessage(err) },
          'Failed to fetch ebook library collections',
        );
        return reply.code(502).send({ error: 'Unable to reach the ebook library' });
      }
    },
  );

  app.get<{ Params: { kind: string; id: string } }>(
    '/api/books/collections/:kind/:id',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const kindParsed = BookCollectionKindSchema.safeParse(request.params.kind);
      if (!kindParsed.success) {
        return reply.code(400).send({ error: 'Invalid collection kind' });
      }
      if (!/^\d+$/.test(request.params.id)) {
        return reply.code(400).send({ error: 'Invalid collection ID' });
      }

      const source = opts.sources.active();
      try {
        const result = source?.listCollectionBooks
          ? await source.listCollectionBooks(kindParsed.data, request.params.id)
          : {
              configured: false,
              feed: 'all' as const,
              query: '',
              books: [],
              hasMore: false,
              nextOffset: null,
            };
        const seriesById =
          result.books.length > 0 && source
            ? opts.libraryIndex.seriesByExternalId(source.sourceId)
            : new Map<string, IndexedSeriesEntry>();
        const books = result.books.map((book) => {
          const { seriesName, seriesPosition } = resolveBookSeries(
            book.seriesName,
            book.seriesPosition,
            seriesById.get(String(book.id)),
          );
          return {
            ...book,
            ...(seriesName !== undefined ? { seriesName } : {}),
            ...(seriesPosition !== undefined ? { seriesPosition } : {}),
          };
        });
        return BooksListResponseSchema.parse({ ...result, books });
      } catch (err) {
        request.log.warn(
          {
            source: source?.label,
            kind: kindParsed.data,
            collectionId: request.params.id,
            err: errorMessage(err),
          },
          'Failed to fetch ebook library collection books',
        );
        return reply.code(502).send({ error: 'Unable to reach the ebook library' });
      }
    },
  );

  app.get<{ Params: { id: string }; Querystring: { size?: string } }>(
    '/api/books/:id/cover',
    {
      preHandler: [requireAuth],
      config: {
        rateLimit: MEDIA_ART_RATE_LIMIT,
      },
    },
    async (request, reply) => {
      const bookId = parsePositiveIntParam(request.params.id);
      if (bookId === null) {
        return reply.code(400).send({ error: 'Invalid book ID' });
      }
      const queryParsed = CoverSizeQuerySchema.safeParse(request.query ?? {});
      if (!queryParsed.success) {
        return reply.code(400).send({ error: 'Invalid cover size' });
      }

      const source = opts.sources.active();
      try {
        const cover = source ? await source.fetchCover(bookId, queryParsed.data.size) : null;
        if (!cover) {
          return reply.code(404).send({ error: 'Cover not found' });
        }
        return sendCoverResponse(request, reply, cover);
      } catch (err) {
        request.log.warn(
          { source: source?.label, bookId, err: errorMessage(err) },
          'Failed to proxy ebook cover',
        );
        return reply.code(502).send({ error: 'Unable to load book cover' });
      }
    },
  );

  app.get<{
    Params: { id: string; format: string };
    Querystring: { title?: string; authors?: string };
  }>(
    '/api/books/:id/download/:format',
    {
      preHandler: [requireAuth],
      compress: false,
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const bookId = parsePositiveIntParam(request.params.id);
      if (bookId === null) {
        return reply.code(400).send({ error: 'Invalid book ID' });
      }

      const formatParsed = BookFormatSchema.safeParse(request.params.format.toLowerCase());
      if (!formatParsed.success) {
        return reply.code(400).send({ error: 'Unsupported book format' });
      }

      const source = opts.sources.active();
      try {
        const payload = source ? await source.fetchDownload(bookId, formatParsed.data) : null;
        if (!payload) {
          return reply.code(404).send({ error: 'Book file not found' });
        }

        const rawTitle =
          typeof request.query.title === 'string' ? request.query.title.trim().slice(0, 240) : '';
        const rawAuthors =
          typeof request.query.authors === 'string'
            ? request.query.authors
                .split(',')
                .map((a) => a.trim().slice(0, 120))
                .filter((a) => a.length > 0)
                .slice(0, 10)
            : [];
        recordBookDownload(opts.db, {
          userId: authSession.user.id,
          bookId,
          title: rawTitle.length > 0 ? rawTitle : payload.filename,
          authors: rawAuthors,
          format: formatParsed.data,
        });

        return reply
          .code(200)
          .header('Content-Type', payload.contentType)
          .header('Content-Disposition', contentDisposition(payload.filename))
          .header('Cache-Control', 'private, no-store')
          .send(payload.buffer);
      } catch (err) {
        request.log.warn(
          {
            source: source?.label,
            bookId,
            format: formatParsed.data,
            err: errorMessage(err),
          },
          'Failed to download book from the ebook library',
        );
        return reply.code(502).send({ error: 'Unable to download book from the ebook library' });
      }
    },
  );
}
