import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  MusicLibraryAlbumDetailResponseSchema,
  MusicLibraryAlbumSortSchema,
  MusicLibraryAlbumsResponseSchema,
  MusicLibraryArtistDetailResponseSchema,
  MusicLibraryArtistsResponseSchema,
  MusicLibraryExternalIdSchema,
  MusicLibrarySourceIdSchema,
  type MusicLibraryAlbum,
  type MusicLibraryArtist,
} from '@homelobby/shared';
import type { MusicLibrarySource, MusicLibrarySourceRegistry } from '../services/musicLibrary/index.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { MEDIA_ART_RATE_LIMIT } from '../security/rateLimit.js';
import { errorMessage } from './shared.js';

const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 100;
const MAX_PAGE = 10_000;

export interface MusicLibraryRoutesOptions {
  readonly db: Database.Database;
  readonly sources: MusicLibrarySourceRegistry;
  readonly sessionSecret?: string;
}

function parseBoundedInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min) return fallback;
  return Math.min(parsed, max);
}

export async function registerMusicLibraryRoutes(
  app: FastifyInstance,
  opts: MusicLibraryRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  function resolveSource(sourceIdRaw: string, idRaw: string): { source: MusicLibrarySource; id: string } | null {
    const sourceId = MusicLibrarySourceIdSchema.safeParse(sourceIdRaw);
    const id = MusicLibraryExternalIdSchema.safeParse(idRaw);
    if (!sourceId.success || !id.success) return null;
    const source = opts.sources.get(sourceId.data);
    if (!source || !source.isAvailable()) return null;
    return { source, id: id.data };
  }

  function availableSources(): MusicLibrarySource[] {
    return opts.sources.list().filter((source) => source.isAvailable());
  }

  app.get<{ Querystring: { q?: string; sort?: string; page?: string; limit?: string } }>(
    '/api/music-library/albums',
    { preHandler: [requireAuth], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const q = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';
      const sort = MusicLibraryAlbumSortSchema.safeParse(request.query.sort ?? 'recent');
      if (!sort.success) return reply.code(400).send({ error: 'Invalid sort' });
      const page = parseBoundedInt(request.query.page, 0, 0, MAX_PAGE);
      const limit = parseBoundedInt(request.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
      const targets = availableSources();
      if (targets.length === 0) {
        return MusicLibraryAlbumsResponseSchema.parse({ configured: false, items: [], hasMore: false });
      }
      const items: MusicLibraryAlbum[] = [];
      let hasMore = false;
      let failures = 0;
      for (const source of targets) {
        try {
          const result = await source.listAlbums({ q, sort: sort.data, page, limit });
          items.push(...result.items);
          hasMore = hasMore || result.hasMore;
        } catch (err) {
          failures += 1;
          request.log.warn(
            { sourceId: source.sourceId, err: errorMessage(err) },
            'Failed to list albums from music library source',
          );
        }
      }
      if (failures === targets.length) {
        return reply.code(502).send({ error: 'Unable to reach the music library' });
      }
      if (sort.data === 'name' && targets.length > 1) items.sort((a, b) => a.title.localeCompare(b.title));
      return MusicLibraryAlbumsResponseSchema.parse({ configured: true, items, hasMore });
    },
  );

  app.get<{ Querystring: { q?: string; page?: string; limit?: string } }>(
    '/api/music-library/artists',
    { preHandler: [requireAuth], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const q = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';
      const page = parseBoundedInt(request.query.page, 0, 0, MAX_PAGE);
      const limit = parseBoundedInt(request.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
      const targets = availableSources();
      if (targets.length === 0) {
        return MusicLibraryArtistsResponseSchema.parse({ configured: false, items: [], hasMore: false });
      }
      const items: MusicLibraryArtist[] = [];
      let hasMore = false;
      let failures = 0;
      for (const source of targets) {
        try {
          const result = await source.listArtists({ q, page, limit });
          items.push(...result.items);
          hasMore = hasMore || result.hasMore;
        } catch (err) {
          failures += 1;
          request.log.warn(
            { sourceId: source.sourceId, err: errorMessage(err) },
            'Failed to list artists from music library source',
          );
        }
      }
      if (failures === targets.length) {
        return reply.code(502).send({ error: 'Unable to reach the music library' });
      }
      if (targets.length > 1) items.sort((a, b) => a.name.localeCompare(b.name));
      return MusicLibraryArtistsResponseSchema.parse({ configured: true, items, hasMore });
    },
  );

  app.get<{ Params: { sourceId: string; albumId: string } }>(
    '/api/music-library/:sourceId/albums/:albumId',
    { preHandler: [requireAuth], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const resolved = resolveSource(request.params.sourceId, request.params.albumId);
      if (!resolved) return reply.code(404).send({ error: 'Album not found' });
      try {
        const detail = await resolved.source.getAlbum(resolved.id);
        if (!detail) return reply.code(404).send({ error: 'Album not found' });
        return MusicLibraryAlbumDetailResponseSchema.parse(detail);
      } catch (err) {
        request.log.warn(
          { sourceId: resolved.source.sourceId, albumId: resolved.id, err: errorMessage(err) },
          'Failed to fetch album from music library source',
        );
        return reply.code(502).send({ error: 'Unable to reach the music library' });
      }
    },
  );

  app.get<{ Params: { sourceId: string; artistId: string } }>(
    '/api/music-library/:sourceId/artists/:artistId',
    { preHandler: [requireAuth], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const resolved = resolveSource(request.params.sourceId, request.params.artistId);
      if (!resolved) return reply.code(404).send({ error: 'Artist not found' });
      try {
        const detail = await resolved.source.getArtist(resolved.id);
        if (!detail) return reply.code(404).send({ error: 'Artist not found' });
        return MusicLibraryArtistDetailResponseSchema.parse(detail);
      } catch (err) {
        request.log.warn(
          { sourceId: resolved.source.sourceId, artistId: resolved.id, err: errorMessage(err) },
          'Failed to fetch artist from music library source',
        );
        return reply.code(502).send({ error: 'Unable to reach the music library' });
      }
    },
  );

  app.get<{ Params: { sourceId: string; coverId: string } }>(
    '/api/music-library/:sourceId/cover/:coverId',
    { preHandler: [requireAuth], config: { rateLimit: MEDIA_ART_RATE_LIMIT } },
    async (request, reply) => {
      const resolved = resolveSource(request.params.sourceId, request.params.coverId);
      if (!resolved) return reply.code(404).send({ error: 'Cover not found' });
      try {
        const cover = await resolved.source.fetchCover(resolved.id);
        if (!cover) return reply.code(404).send({ error: 'Cover not found' });
        return reply
          .code(200)
          .header('Content-Type', cover.contentType)
          .header('Cache-Control', 'private, max-age=3600')
          .send(cover.buffer);
      } catch (err) {
        request.log.warn(
          { sourceId: resolved.source.sourceId, coverId: resolved.id, err: errorMessage(err) },
          'Failed to proxy music library cover',
        );
        return reply.code(502).send({ error: 'Unable to load cover' });
      }
    },
  );
}
