import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AudiobookCollectionsResponseSchema,
  AudiobookSortSchema,
  AudiobooksResponseSchema,
} from '@homelobby/shared';
import type { AudiobookshelfClient } from '../providers/index.js';
import type { LibraryIndexService } from '../services/libraryIndex/service.js';
import { createAuthPreHandlers } from '../security/sessions.js';

const ITEM_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 100;

export interface AudiobooksRoutesOptions {
  readonly db: Database.Database;
  readonly audiobookshelf: AudiobookshelfClient;
  readonly libraryIndex: LibraryIndexService;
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

      try {
        const result = await opts.audiobookshelf.listAudiobooks({ q, sort, limit });
        const formats = opts.libraryIndex.lookup(
          result.items.map((item) => ({ title: item.title, authors: item.authors })),
        );
        const items = result.items.map((item, i) => ({
          ...item,
          hasEbook: (formats.itemResults[i] ?? []).includes('ebook'),
          libraryMatches: (formats.itemMatches[i] ?? []).filter((m) => m.format !== 'audiobook'),
        }));
        return AudiobooksResponseSchema.parse({ ...result, items });
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Audiobookshelf catalog',
        );
        return reply.code(502).send({ error: 'Unable to reach Audiobookshelf library' });
      }
    },
  );

  app.get(
    '/api/audiobooks/collections',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      try {
        const result = opts.audiobookshelf.listCollections
          ? await opts.audiobookshelf.listCollections()
          : { configured: false, collections: [], series: [] };
        return AudiobookCollectionsResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Audiobookshelf collections',
        );
        return reply.code(502).send({ error: 'Unable to reach Audiobookshelf library' });
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/audiobooks/:id/cover',
    {
      preHandler: [requireAuth],
      config: {
        rateLimit: false,
      },
    },
    async (request, reply) => {
      const itemId = parseItemId(request.params.id);
      if (itemId === null) {
        return reply.code(400).send({ error: 'Invalid audiobook ID' });
      }

      try {
        const cover = await opts.audiobookshelf.fetchCover(itemId);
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
          { itemId, err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to proxy Audiobookshelf cover',
        );
        return reply.code(502).send({ error: 'Unable to load audiobook cover' });
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/audiobooks/:id/download',
    {
      preHandler: [requireAuth],
      config: {
        rateLimit: { max: 15, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      const itemId = parseItemId(request.params.id);
      if (itemId === null) {
        return reply.code(400).send({ error: 'Invalid audiobook ID' });
      }

      const controller = new AbortController();
      const onClientClose = () => {
        if (!reply.raw.writableFinished) {
          controller.abort();
        }
      };
      request.raw.once('close', onClientClose);

      try {
        const payload = await opts.audiobookshelf.fetchDownloadStream(itemId, {
          signal: controller.signal,
        });
        if (!payload) {
          request.raw.off('close', onClientClose);
          return reply.code(404).send({ error: 'Audiobook not found' });
        }

        const contentType =
          payload.response.headers.get('content-type')?.split(';')[0]?.trim() ||
          'application/octet-stream';
        const contentLength = payload.response.headers.get('content-length');

        reply
          .code(200)
          .header('Content-Type', contentType)
          .header('Content-Disposition', `attachment; filename="${payload.filename}"`)
          .header('Cache-Control', 'private, no-store');

        if (contentLength && /^\d+$/.test(contentLength)) {
          reply.header('Content-Length', contentLength);
        }

        if (payload.body) {
          const nodeStream = Readable.fromWeb(
            payload.body as unknown as NodeReadableStream<Uint8Array>,
          );
          nodeStream.on('error', (streamErr) => {
            const message = streamErr instanceof Error ? streamErr.message : 'Unknown error';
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
          { itemId, err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to download audiobook from Audiobookshelf',
        );
        return reply.code(502).send({ error: 'Unable to download audiobook from Audiobookshelf' });
      }
    },
  );
}
