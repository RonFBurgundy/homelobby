import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  PodcastDetailResponseSchema,
  PodcastExternalIdSchema,
  PodcastSourceIdSchema,
  PodcastsResponseSchema,
  RecentPodcastEpisodesResponseSchema,
  type PodcastSummary,
  type RecentPodcastEpisode,
} from '@homelobby/shared';
import type { PodcastSource, PodcastSourceRegistry } from '../services/podcasts/index.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { contentDisposition } from '../providers/media.js';
import { MEDIA_ART_RATE_LIMIT } from '../security/rateLimit.js';
import { errorMessage, requireSession, safeRecordDownloadActivity, sendCoverResponse } from './shared.js';

const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 100;
const DEFAULT_EPISODE_LIMIT = 25;
const MAX_EPISODE_LIMIT = 100;
const MAX_PAGE = 10_000;
const MAX_OFFSET = 100_000;

export interface PodcastsRoutesOptions {
  readonly db: Database.Database;
  readonly sources: PodcastSourceRegistry;
  readonly sessionSecret?: string;
}

function parseBoundedInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min) return fallback;
  return Math.min(parsed, max);
}

export async function registerPodcastsRoutes(
  app: FastifyInstance,
  opts: PodcastsRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  function resolveSource(
    sourceIdRaw: string,
    podcastIdRaw: string,
  ): { source: PodcastSource; podcastId: string } | null {
    const sourceId = PodcastSourceIdSchema.safeParse(sourceIdRaw);
    const podcastId = PodcastExternalIdSchema.safeParse(podcastIdRaw);
    if (!sourceId.success || !podcastId.success) return null;
    const source = opts.sources.get(sourceId.data);
    if (!source || !source.isAvailable()) return null;
    return { source, podcastId: podcastId.data };
  }

  app.get<{ Querystring: { q?: string; page?: string; limit?: string } }>(
    '/api/podcasts',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const q = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';
      const page = parseBoundedInt(request.query.page, 0, 0, MAX_PAGE);
      const limit = parseBoundedInt(request.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
      const available = opts.sources.list().filter((source) => source.isAvailable());
      if (available.length === 0) {
        return PodcastsResponseSchema.parse({ configured: false, items: [], hasMore: false });
      }
      const items: PodcastSummary[] = [];
      let hasMore = false;
      let failures = 0;
      for (const source of available) {
        try {
          const result = await source.list({ q, page, limit });
          items.push(...result.items);
          hasMore = hasMore || result.hasMore;
        } catch (err) {
          failures += 1;
          request.log.warn(
            { sourceId: source.sourceId, err: errorMessage(err) },
            'Failed to list podcasts from source',
          );
        }
      }
      if (failures === available.length) {
        return reply.code(502).send({ error: 'Unable to reach the podcast library' });
      }
      items.sort((a, b) => a.title.localeCompare(b.title));
      return PodcastsResponseSchema.parse({ configured: true, items, hasMore });
    },
  );

  app.get<{ Querystring: { limit?: string } }>(
    '/api/podcasts/recent-episodes',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const limit = parseBoundedInt(request.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
      const available = opts.sources.list().filter((source) => source.isAvailable());
      if (available.length === 0) {
        return RecentPodcastEpisodesResponseSchema.parse({ configured: false, items: [] });
      }
      const items: RecentPodcastEpisode[] = [];
      let failures = 0;
      for (const source of available) {
        try {
          items.push(...(await source.recentEpisodes(limit)));
        } catch (err) {
          failures += 1;
          request.log.warn(
            { sourceId: source.sourceId, err: errorMessage(err) },
            'Failed to list recent podcast episodes from source',
          );
        }
      }
      if (failures === available.length) {
        return reply.code(502).send({ error: 'Unable to reach the podcast library' });
      }
      items.sort((a, b) => {
        const ta = a.publishedAt ? Date.parse(a.publishedAt) : Number.NEGATIVE_INFINITY;
        const tb = b.publishedAt ? Date.parse(b.publishedAt) : Number.NEGATIVE_INFINITY;
        const va = Number.isFinite(ta) ? ta : Number.NEGATIVE_INFINITY;
        const vb = Number.isFinite(tb) ? tb : Number.NEGATIVE_INFINITY;
        if (vb !== va) return vb - va;
        return a.title.localeCompare(b.title);
      });
      return RecentPodcastEpisodesResponseSchema.parse({
        configured: true,
        items: items.slice(0, limit),
      });
    },
  );

  app.get<{
    Params: { sourceId: string; podcastId: string };
    Querystring: { offset?: string; limit?: string };
  }>(
    '/api/podcasts/:sourceId/:podcastId',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const resolved = resolveSource(request.params.sourceId, request.params.podcastId);
      if (!resolved) return reply.code(404).send({ error: 'Podcast not found' });
      const offset = parseBoundedInt(request.query.offset, 0, 0, MAX_OFFSET);
      const limit = parseBoundedInt(request.query.limit, DEFAULT_EPISODE_LIMIT, 1, MAX_EPISODE_LIMIT);
      try {
        const detail = await resolved.source.get(resolved.podcastId, { offset, limit });
        if (!detail) return reply.code(404).send({ error: 'Podcast not found' });
        return PodcastDetailResponseSchema.parse(detail);
      } catch (err) {
        request.log.warn(
          { sourceId: resolved.source.sourceId, podcastId: resolved.podcastId, err: errorMessage(err) },
          'Failed to fetch podcast',
        );
        return reply.code(502).send({ error: 'Unable to reach the podcast library' });
      }
    },
  );

  app.get<{ Params: { sourceId: string; podcastId: string } }>(
    '/api/podcasts/:sourceId/:podcastId/cover',
    {
      preHandler: [requireAuth],
      config: { rateLimit: MEDIA_ART_RATE_LIMIT },
    },
    async (request, reply) => {
      const resolved = resolveSource(request.params.sourceId, request.params.podcastId);
      if (!resolved) return reply.code(404).send({ error: 'Cover not found' });
      try {
        const cover = await resolved.source.fetchCover(resolved.podcastId);
        if (!cover) return reply.code(404).send({ error: 'Cover not found' });
        return sendCoverResponse(request, reply, cover);
      } catch (err) {
        request.log.warn(
          { sourceId: resolved.source.sourceId, podcastId: resolved.podcastId, err: errorMessage(err) },
          'Failed to proxy podcast cover',
        );
        return reply.code(502).send({ error: 'Unable to load podcast cover' });
      }
    },
  );

  app.get<{
    Params: { sourceId: string; podcastId: string; episodeId: string };
    Querystring: { title?: string };
  }>(
    '/api/podcasts/:sourceId/:podcastId/episodes/:episodeId/download',
    {
      preHandler: [requireAuth],
      compress: false,
      config: { rateLimit: { max: 15, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const resolved = resolveSource(request.params.sourceId, request.params.podcastId);
      const episodeId = PodcastExternalIdSchema.safeParse(request.params.episodeId);
      if (!resolved || !episodeId.success) {
        return reply.code(404).send({ error: 'Episode not found' });
      }

      const controller = new AbortController();
      const onClientClose = (): void => {
        if (!reply.raw.writableFinished) controller.abort();
      };
      request.raw.once('close', onClientClose);

      try {
        const payload = await resolved.source.fetchEpisodeDownload(resolved.podcastId, episodeId.data, {
          signal: controller.signal,
        });
        if (!payload) {
          request.raw.off('close', onClientClose);
          return reply.code(404).send({ error: 'Episode not found' });
        }

        safeRecordDownloadActivity(opts.db, request, {
          userId: authSession.user.id,
          serviceSlug: resolved.source.sourceId,
          mediaType: 'podcast',
          itemId: episodeId.data,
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
          .header('Content-Disposition', contentDisposition(payload.filename, 'episode'))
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
                podcastId: resolved.podcastId,
                episodeId: episodeId.data,
                err: errorMessage(streamErr),
              },
              'Podcast episode download stream aborted',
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
            podcastId: resolved.podcastId,
            episodeId: episodeId.data,
            err: errorMessage(err),
          },
          'Failed to download podcast episode',
        );
        return reply.code(502).send({ error: 'Unable to download the episode' });
      }
    },
  );
}
