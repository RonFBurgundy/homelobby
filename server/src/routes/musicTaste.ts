import type Database from 'better-sqlite3';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  type AuthUser,
  DiscoverItemEventSchema,
  HistoryImportBatchRequestSchema,
  HistoryImportBatchResponseSchema,
  HistoryImportProgressSchema,
  HistoryImportSourcesResponseSchema,
  MUSIC_GENRE_SEARCH_LIMIT,
  MusicGenreSearchQuerySchema,
  MusicGenreSearchResponseSchema,
  MusicTasteSourcesResponseSchema,
  StartHistoryImportRequestSchema,
  StartHistoryImportResponseSchema,
  TasteFeedbackKindSchema,
  TasteFeedbackRequestSchema,
  TasteFeedbackResponseSchema,
  TasteGenresUpdateSchema,
  TasteMapSchema,
  TasteMapTimelineSchema,
  TasteMapWindowSchema,
  TasteSettingsSchema,
} from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import {
  MusicHistoryImportError,
  MusicTasteNotFoundError,
  MusicTasteUnavailableError,
  NoMusicTasteSourceError,
  searchGenres,
  type MusicTasteService,
} from '../services/musicTaste/index.js';

export interface MusicTasteRoutesOptions {
  readonly db: Database.Database;
  readonly service: MusicTasteService;
  /** Genre names held by the music libraries this viewer may see. */
  readonly libraryGenres: (user: AuthUser) => readonly string[];
  readonly sessionSecret?: string;
}

const KeySchema = z.string().trim().min(1).max(300);
const SourceIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);
const JobIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const READ_LIMIT = { rateLimit: { max: 60, timeWindow: '1 minute' } };
const WRITE_LIMIT = { rateLimit: { max: 30, timeWindow: '1 minute' } };
const EVENT_LIMIT = { rateLimit: { max: 240, timeWindow: '1 minute' } };
const PLAYS_LIMIT = { rateLimit: { max: 400, timeWindow: '15 minutes' } };

function sendError(reply: FastifyReply, err: unknown): FastifyReply {
  if (err instanceof NoMusicTasteSourceError) {
    return reply.code(404).send({ error: 'Taste discovery is not set up for this account' });
  }
  if (err instanceof MusicTasteNotFoundError) {
    return reply.code(404).send({ error: 'Not found' });
  }
  if (err instanceof MusicHistoryImportError) {
    return reply.code(err.status).send({ error: err.reason });
  }
  if (err instanceof MusicTasteUnavailableError) {
    return reply.code(503).send({ error: err.reason });
  }
  throw err;
}

/**
 * Taste map, taste feedback and Discover events over whichever taste source the user has. Source
 * failures are logged by the service and answered with fixed text; upstream bodies are never
 * forwarded.
 */
export async function registerMusicTasteRoutes(
  app: FastifyInstance,
  opts: MusicTasteRoutesOptions,
): Promise<void> {
  const { requireAuth, requireCsrf } = createAuthPreHandlers(opts.db, opts.sessionSecret);
  const { service } = opts;

  app.get('/api/taste/sources', { preHandler: [requireAuth], config: READ_LIMIT }, async (request, reply) => {
    const user = request.authSession?.user;
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    return MusicTasteSourcesResponseSchema.parse({ sources: service.sources(user) });
  });

  app.get<{ Querystring: { window?: string } }>(
    '/api/taste/map',
    { preHandler: [requireAuth], config: READ_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const window = TasteMapWindowSchema.safeParse(request.query.window ?? '365d');
      if (!window.success) return reply.code(400).send({ error: 'Window must be 30d, 365d, all or time' });
      try {
        return TasteMapSchema.parse(await service.tasteMap(user, window.data));
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.get(
    '/api/taste/map/timeline',
    { preHandler: [requireAuth], config: READ_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      try {
        return TasteMapTimelineSchema.parse(await service.tasteMapTimeline(user));
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.get('/api/taste/settings', { preHandler: [requireAuth], config: READ_LIMIT }, async (request, reply) => {
    const user = request.authSession?.user;
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    try {
      return TasteSettingsSchema.parse(await service.tasteSettings(user));
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get(
    '/api/music/taste/genres/search',
    { preHandler: [requireAuth], config: READ_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const query = MusicGenreSearchQuerySchema.safeParse(request.query);
      if (!query.success) return reply.code(400).send({ error: 'Search needs 1 to 60 characters' });
      let taste: string[] = [];
      try {
        const settings = await service.tasteSettings(user);
        taste = [...settings.likedGenres, ...settings.hiddenGenres, ...settings.suggestedGenres];
      } catch (err) {
        // The library genres still answer when there is no taste source or it is down.
        if (err instanceof MusicTasteUnavailableError) {
          request.log.warn({ err: err.reason }, 'Genre search left out the taste source');
        } else if (!(err instanceof NoMusicTasteSourceError)) {
          throw err;
        }
      }
      return MusicGenreSearchResponseSchema.parse({
        genres: searchGenres([taste, opts.libraryGenres(user)], query.data.q, MUSIC_GENRE_SEARCH_LIMIT),
      });
    },
  );

  app.put(
    '/api/taste/genres',
    { preHandler: [requireAuth, requireCsrf], config: WRITE_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const body = TasteGenresUpdateSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: 'Invalid genre list' });
      try {
        return TasteSettingsSchema.parse(
          await service.setLikedGenres(user, body.data.liked, body.data.hidden),
        );
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.post(
    '/api/taste/feedback',
    { preHandler: [requireAuth, requireCsrf], config: WRITE_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const body = TasteFeedbackRequestSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: 'Invalid feedback' });
      try {
        return TasteFeedbackResponseSchema.parse(await service.feedback(user, body.data));
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.delete<{ Params: { kind: string; key: string } }>(
    '/api/taste/feedback/:kind/:key',
    { preHandler: [requireAuth, requireCsrf], config: WRITE_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const kind = TasteFeedbackKindSchema.safeParse(request.params.kind);
      const key = KeySchema.safeParse(request.params.key);
      if (!kind.success || !key.success) return reply.code(400).send({ error: 'Invalid feedback' });
      try {
        return TasteSettingsSchema.parse(await service.undoFeedback(user, kind.data, key.data));
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.post(
    '/api/taste/events',
    { preHandler: [requireAuth, requireCsrf], config: EVENT_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const body = DiscoverItemEventSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: 'Invalid event' });
      try {
        // The service logs and swallows upstream failures; events never block the UI.
        await service.recordEvent(user, body.data);
      } catch (err) {
        if (!(err instanceof NoMusicTasteSourceError)) throw err;
        return sendError(reply, err);
      }
      return reply.code(202).send({ ok: true });
    },
  );

  app.get(
    '/api/taste/history-import/sources',
    { preHandler: [requireAuth], config: READ_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      return HistoryImportSourcesResponseSchema.parse({
        sources: service.historyImportSources(user),
      });
    },
  );

  app.post<{ Params: { sourceId: string } }>(
    '/api/taste/history-import/:sourceId/jobs',
    { preHandler: [requireAuth, requireCsrf], config: WRITE_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const sourceId = SourceIdSchema.safeParse(request.params.sourceId);
      if (!sourceId.success) return reply.code(400).send({ error: 'Invalid source id' });
      const body = StartHistoryImportRequestSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: 'Invalid import request' });
      try {
        return reply
          .code(202)
          .send(
            StartHistoryImportResponseSchema.parse(
              await service.startHistoryImport(user, sourceId.data, body.data),
            ),
          );
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.post<{ Params: { sourceId: string; jobId: string } }>(
    '/api/taste/history-import/:sourceId/jobs/:jobId/plays',
    { preHandler: [requireAuth, requireCsrf], bodyLimit: 1_048_576, config: PLAYS_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const sourceId = SourceIdSchema.safeParse(request.params.sourceId);
      const jobId = JobIdSchema.safeParse(request.params.jobId);
      if (!sourceId.success || !jobId.success) {
        return reply.code(400).send({ error: 'Invalid import job' });
      }
      const body = HistoryImportBatchRequestSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: 'Invalid plays batch' });
      try {
        return HistoryImportBatchResponseSchema.parse(
          await service.sendHistoryImportBatch(user, sourceId.data, jobId.data, body.data),
        );
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.post<{ Params: { sourceId: string; jobId: string } }>(
    '/api/taste/history-import/:sourceId/jobs/:jobId/finish',
    { preHandler: [requireAuth, requireCsrf], config: WRITE_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const sourceId = SourceIdSchema.safeParse(request.params.sourceId);
      const jobId = JobIdSchema.safeParse(request.params.jobId);
      if (!sourceId.success || !jobId.success) {
        return reply.code(400).send({ error: 'Invalid import job' });
      }
      try {
        return HistoryImportProgressSchema.parse(
          await service.finishHistoryImport(user, sourceId.data, jobId.data),
        );
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.post<{ Params: { sourceId: string; jobId: string } }>(
    '/api/taste/history-import/:sourceId/jobs/:jobId/abort',
    { preHandler: [requireAuth, requireCsrf], config: WRITE_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const sourceId = SourceIdSchema.safeParse(request.params.sourceId);
      const jobId = JobIdSchema.safeParse(request.params.jobId);
      if (!sourceId.success || !jobId.success) {
        return reply.code(400).send({ error: 'Invalid import job' });
      }
      try {
        return HistoryImportProgressSchema.parse(
          await service.abortHistoryImport(user, sourceId.data, jobId.data),
        );
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.get<{ Params: { sourceId: string; jobId: string } }>(
    '/api/taste/history-import/:sourceId/jobs/:jobId',
    { preHandler: [requireAuth], config: READ_LIMIT },
    async (request, reply) => {
      const user = request.authSession?.user;
      if (!user) return reply.code(401).send({ error: 'Authentication required' });
      const sourceId = SourceIdSchema.safeParse(request.params.sourceId);
      const jobId = JobIdSchema.safeParse(request.params.jobId);
      if (!sourceId.success || !jobId.success) {
        return reply.code(400).send({ error: 'Invalid import job' });
      }
      try {
        return HistoryImportProgressSchema.parse(
          await service.getHistoryImportStatus(user, sourceId.data, jobId.data),
        );
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );
}
