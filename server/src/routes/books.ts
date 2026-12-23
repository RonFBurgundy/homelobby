import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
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
  upsertBookBookmark,
} from '../db/books.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { BookLibraryProvider } from '../providers/index.js';
import type { LibraryIndexService } from '../services/libraryIndex/service.js';
import type { IndexedSeriesEntry } from '../services/libraryIndex/store.js';
import type { SmtpMailer } from '../services/smtpClient.js';

export interface BooksRoutesOptions {
  readonly db: Database.Database;
  readonly calibreWeb: BookLibraryProvider;
  readonly libraryIndex: LibraryIndexService;
  readonly smtpMailer?: SmtpMailer;
  readonly sessionSecret?: string;
}

function parseBookIdParam(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return null;
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return null;
  }
  return id;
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

  app.get(
    '/api/books/activity',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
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
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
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
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const bookId = parseBookIdParam(request.params.bookId);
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
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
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
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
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
        const message = err instanceof Error ? err.message : 'Unable to save e-reader device';
        if (message.includes('Maximum of 10')) {
          return reply.code(400).send({ error: message });
        }
        throw err;
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/books/ereaders/:id',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const deviceId = parseBookIdParam(request.params.id);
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
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      if (!opts.smtpMailer?.isConfigured) {
        return reply.code(503).send({ error: 'Email delivery is not configured on this server' });
      }

      const bookId = parseBookIdParam(request.params.id);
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

      let payload: Awaited<ReturnType<BookLibraryProvider['fetchDownload']>>;
      try {
        payload = await opts.calibreWeb.fetchDownload(bookId, parsed.data.format);
      } catch (err) {
        request.log.warn(
          { bookId, format: parsed.data.format, err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch book from Calibre-Web for e-reader delivery',
        );
        return reply.code(502).send({ error: 'Unable to fetch book from Calibre-Web' });
      }

      if (!payload) {
        return reply.code(404).send({ error: 'Book file not found' });
      }

      const bookTitle = parsed.data.title.length > 0 ? parsed.data.title : payload.filename;
      const authorLine = parsed.data.authors.length > 0 ? ` by ${parsed.data.authors.join(', ')}` : '';
      const subject = `Send to e-Reader: ${bookTitle}`;
      const text = `Attached is "${bookTitle}"${authorLine} (${parsed.data.format.toUpperCase()}) sent from Home Lobby.`;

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
          { bookId, format: parsed.data.format, err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to send book to e-reader via SMTP',
        );
        return reply.code(502).send({ error: 'Unable to send book via email' });
      }

      recordBookDownload(opts.db, {
        userId: authSession.user.id,
        bookId,
        title: bookTitle,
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

      try {
        const result = await opts.calibreWeb.listBooks({ feed, query, offset });
        const formats = opts.libraryIndex.lookup(
          result.books.map((b) => ({ title: b.title, authors: b.authors })),
        );
        const seriesById =
          result.books.length > 0
            ? opts.libraryIndex.seriesByExternalId('calibre-web')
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
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Calibre-Web books',
        );
        return reply.code(502).send({ error: 'Unable to reach Calibre-Web library' });
      }
    },
  );

  app.get(
    '/api/books/collections',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      try {
        const result = opts.calibreWeb.listCollections
          ? await opts.calibreWeb.listCollections()
          : { configured: false, shelves: [], series: [] };
        return BookCollectionsResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Calibre-Web collections',
        );
        return reply.code(502).send({ error: 'Unable to reach Calibre-Web library' });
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

      try {
        const result = opts.calibreWeb.listCollectionBooks
          ? await opts.calibreWeb.listCollectionBooks(kindParsed.data, request.params.id)
          : {
              configured: false,
              feed: 'all' as const,
              query: '',
              books: [],
              hasMore: false,
              nextOffset: null,
            };
        const seriesById =
          result.books.length > 0
            ? opts.libraryIndex.seriesByExternalId('calibre-web')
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
            kind: kindParsed.data,
            collectionId: request.params.id,
            err: err instanceof Error ? err.message : 'Unknown error',
          },
          'Failed to fetch Calibre-Web collection books',
        );
        return reply.code(502).send({ error: 'Unable to reach Calibre-Web library' });
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/books/:id/cover',
    {
      preHandler: [requireAuth],
      config: {
        rateLimit: false,
      },
    },
    async (request, reply) => {
      const bookId = parseBookIdParam(request.params.id);
      if (bookId === null) {
        return reply.code(400).send({ error: 'Invalid book ID' });
      }

      try {
        const cover = await opts.calibreWeb.fetchCover(bookId);
        if (!cover) {
          return reply.code(404).send({ error: 'Cover not found' });
        }
        return reply
          .code(200)
          .header('Content-Type', cover.contentType)
          .header('Cache-Control', 'private, max-age=3600')
          .send(cover.buffer);
      } catch (err) {
        request.log.warn(
          { bookId, err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to proxy Calibre-Web cover',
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
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const bookId = parseBookIdParam(request.params.id);
      if (bookId === null) {
        return reply.code(400).send({ error: 'Invalid book ID' });
      }

      const formatParsed = BookFormatSchema.safeParse(request.params.format.toLowerCase());
      if (!formatParsed.success) {
        return reply.code(400).send({ error: 'Unsupported book format' });
      }

      try {
        const payload = await opts.calibreWeb.fetchDownload(bookId, formatParsed.data);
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
          .header('Content-Disposition', `attachment; filename="${payload.filename}"`)
          .header('Cache-Control', 'private, no-store')
          .send(payload.buffer);
      } catch (err) {
        request.log.warn(
          { bookId, format: formatParsed.data, err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to download book from Calibre-Web',
        );
        return reply.code(502).send({ error: 'Unable to download book from Calibre-Web' });
      }
    },
  );
}
