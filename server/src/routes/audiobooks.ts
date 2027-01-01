import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AudiobookCollectionsResponseSchema,
  AudiobookSortSchema,
  AudiobooksResponseSchema,
} from '@homelobby/shared';
import type { AudiobookLibrarySourceRegistry } from '../services/bookLibrary/types.js';
import type { ViewerLibraryLookup } from '../services/libraryIndex/visibility.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { contentDisposition } from '../providers/media.js';
import { MEDIA_ART_RATE_LIMIT } from '../security/rateLimit.js';
import { errorMessage, requireSession, safeRecordDownloadActivity, sendCoverResponse } from './shared.js';

const ITEM_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 100;

export interface AudiobooksRoutesOptions {
  readonly db: Database.Database;
  readonly sources: AudiobookLibrarySourceRegistry;
  readonly lookupLibrary: ViewerLibraryLookup;
  readonly sessionSecret?: string;
}

function parseItemId(raw: unknown): string | null {
  if (typeof raw !== 'string' || !ITEM_ID_REGEX.test(raw)) {
    return null;
  }
  return raw;
}

function parseLimit(raw: unknown): number {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return DEFAULT_LIMIT;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return DEFAULT_LIMIT;
  }
  return Math.min(parsed, MAX_LIMIT);
}

export async function registerAudiobooksRoutes(
  app: FastifyInstance,
  opts: AudiobooksRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get<{ Querystring: { q?: string; sort?: string; limit?: string } }>(
    '/api/audiobooks',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const q = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';
      const sortParsed = AudiobookSortSchema.safeParse(request.query.sort ?? 'newest');
      const sort = sortParsed.success ? sortParsed.data : 'newest';
      const limit = parseLimit(request.query.limit);

      const source = opts.sources.active();
      try {
        const result = source
          ? await source.listAudiobooks({ q, sort, limit })
          : { configured: false, items: [], total: 0 };
        const formats = opts.lookupLibrary(
          result.items.map((item) => ({ title: item.title, authors: item.authors })),
          request.authSession?.user,
        );
        const items = result.items.map((item, i) => ({
          ...item,
          hasEbook: (formats.itemResults[i] ?? []).includes('ebook'),
          libraryMatches: (formats.itemMatches[i] ?? []).filter((m) => m.format !== 'audiobook'),
        }));
        return AudiobooksResponseSchema.parse({ ...result, items });
      } catch (err) {
        request.log.warn(
          { source: source?.label, err: errorMessage(err) },
          'Failed to fetch audiobook catalog',
        );
        return reply.code(502).send({ error: 'Unable to reach the audiobook library' });
      }
    },
  );

  app.get(
    '/api/audiobooks/collections',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const source = opts.sources.active();
      try {
        const result = source?.listCollections
          ? await source.listCollections()
          : { configured: false, collections: [], series: [] };
        return AudiobookCollectionsResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { source: source?.label, err: errorMessage(err) },
          'Failed to fetch audiobook collections',
        );
        return reply.code(502).send({ error: 'Unable to reach the audiobook library' });
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/audiobooks/:id/cover',
    {
      preHandler: [requireAuth],
      config: {
        rateLimit: MEDIA_ART_RATE_LIMIT,
      },
    },
    async (request, reply) => {
      const itemId = parseItemId(request.params.id);
      if (itemId === null) {
        return reply.code(400).send({ error: 'Invalid audiobook ID' });
      }

      const source = opts.sources.active();
      try {
        const cover = source ? await source.fetchCover(itemId) : null;
        if (!cover) {
          return reply.code(404).send({ error: 'Cover not found' });
        }
        return sendCoverResponse(request, reply, cover);
      } catch (err) {
        request.log.warn(
          { source: source?.label, itemId, err: errorMessage(err) },
          'Failed to proxy audiobook cover',
        );
        return reply.code(502).send({ error: 'Unable to load audiobook cover' });
      }
    },
  );

  app.get<{
    Params: { id: string };
    Querystring: { title?: string; authors?: string };
  }>(
    '/api/audiobooks/:id/download',
    {
      preHandler: [requireAuth],
      compress: false,
      config: {
        rateLimit: { max: 15, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const itemId = parseItemId(request.params.id);
      if (itemId === null) {
        return reply.code(400).send({ error: 'Invalid audiobook ID' });
      }

      const source = opts.sources.active();
      const controller = new AbortController();
      const onClientClose = () => {
        if (!reply.raw.writableFinished) {
          controller.abort();
        }
      };
      request.raw.once('close', onClientClose);

      try {
        const payload = source
          ? await source.fetchDownloadStream(itemId, { signal: controller.signal })
          : null;
        if (!payload) {
          request.raw.off('close', onClientClose);
          return reply.code(404).send({ error: 'Audiobook not found' });
        }

        const rawAuthors =
          typeof request.query.authors === 'string'
            ? request.query.authors
                .split(',')
                .map((a) => a.trim().slice(0, 120))
                .filter((a) => a.length > 0)
                .slice(0, 10)
                .join(', ')
            : '';
        if (source) {
          safeRecordDownloadActivity(opts.db, request, {
            userId: authSession.user.id,
            serviceSlug: source.sourceId,
            mediaType: 'audiobook',
            itemId: String(itemId),
            rawTitle: request.query.title,
            fallbackFilename: payload.filename,
            subtitle: rawAuthors.length > 0 ? rawAuthors : null,
          });
        }

        const contentType =
          payload.response.headers.get('content-type')?.split(';')[0]?.trim() ||
          'application/octet-stream';
        const contentLength = payload.response.headers.get('content-length');

        reply
          .code(200)
          .header('Content-Type', contentType)
          .header('Content-Disposition', contentDisposition(payload.filename))
          .header('Cache-Control', 'private, no-store');

        if (contentLength && /^\d+$/.test(contentLength)) {
          reply.header('Content-Length', contentLength);
        }

        if (payload.body) {
          const nodeStream = Readable.fromWeb(
            payload.body as unknown as NodeReadableStream<Uint8Array>,
          );
          nodeStream.on('error', (streamErr) => {
            const message = errorMessage(streamErr);
            request.log.warn({ itemId, err: message }, 'Audiobook download stream aborted');
          });
          return reply.send(nodeStream);
        }

        request.raw.off('close', onClientClose);
        const buffer = Buffer.from(await payload.response.arrayBuffer());
        return reply.send(buffer);
      } catch (err) {
        request.raw.off('close', onClientClose);
        request.log.warn(
          { source: source?.label, itemId, err: errorMessage(err) },
          'Failed to download audiobook from the audiobook library',
        );
        return reply.code(502).send({ error: 'Unable to download audiobook from the audiobook library' });
      }
    },
  );
}
