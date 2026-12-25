import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  CreateMusicMixRequestSchema,
  CreateMusicPlaylistRequestSchema,
  MusicMixGenerateResponseSchema,
  MusicMixPreviewResponseSchema,
  MusicMixResultResponseSchema,
  MusicMixSchema,
  MusicMixesResponseSchema,
  UpdateMusicMixRequestSchema,
  CreateMusicBatchRequestSchema,
  CreateMusicBatchResponseSchema,
  CreateMusicRequestResponseSchema,
  CreateMusicRequestSchema,
  AddIssueCommentRequestSchema,
  IssueCommentSchema,
  IssueThreadResponseSchema,
  UpdateIssueStatusRequestSchema,
  CreateTrackseerrIssueSchema,
  MusicAccountResponseSchema,
  MusicArtistProfileSchema,
  MusicDetailResponseSchema,
  MusicDiscoverResponseSchema,
  MusicFeedSchema,
  MusicForMeResponseSchema,
  MusicForMeRowPageSchema,
  MusicItemTypeSchema,
  MusicLayoutResponseSchema,
  MusicPlaylistSchema,
  MusicPlaylistsResponseSchema,
  MusicPlaylistTracksResponseSchema,
  PlexPlaylistItemsResponseSchema,
  PlexPlaylistsResponseSchema,
  MusicRequestsListResponseSchema,
  MusicUnifiedSearchResponseSchema,
  ToggleMusicPlaylistRequestSchema,
  TrackseerrConcertsResponseSchema,
  TrackseerrStoreLinksResponseSchema,
  TrackseerrIssueItemSchema,
  TrackseerrIssuesResponseSchema,
  UpdateMusicLayoutRequestSchema,
} from '@homelobby/shared';
import {
  TRACKSEERR_UNLINKED_MESSAGE,
  TrackseerrForbiddenError,
  TrackseerrHttpError,
} from '../../providers/trackseerr.js';
import {
  mapIssueError,
} from '../../services/issues/index.js';
import { parseDigits, threadedIssueProvider } from '../../routes/shared.js';
import type { MusicRequestProvider } from '../../providers/index.js';
import type { RouteDeps } from '../types.js';
import { registerTrackseerrAccountRoutes } from './accountRoutes.js';

function isTrackseerrUnconfigured(err: unknown): boolean {
  return err instanceof Error && err.message === 'TrackSeerr is not configured';
}

const MUSIC_ISSUE_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * TrackSeerr (music) request routes under `/api/requests/music`: discovery, For Me, playlists,
 * mixes, concerts, store links and issue threads. Registered by the TrackSeerr descriptor's
 * `registerRoutes`; URLs, guards and payloads are unchanged.
 */
export async function registerTrackseerrRoutes(
  app: FastifyInstance,
  deps: RouteDeps<MusicRequestProvider>,
): Promise<void> {
  await registerTrackseerrRoutesGated(app, {
    ...deps,
    guards: { ...deps.guards, requireAuth: withUnlinkedGate(deps.guards.requireAuth) },
  });
}

/**
 * GET routes with no meaningful empty shape (a single calendar file, one issue thread); an unlinked
 * user gets the same 409 as a mutation instead of a generic upstream failure.
 */
const UNLINKED_GATED_GET_ROUTES: ReadonlySet<string> = new Set([
  '/api/requests/music/concerts/:eventId/calendar.ics',
  '/api/requests/music/issues/:id/comments',
]);

/**
 * Wraps the shared auth guard: after normal authentication, a user without a Plex identity is
 * stopped with a 409 on every mutation (and the gated GETs above) before any handler or upstream
 * call. Every other GET reaches the provider, which returns its empty shape for unlinked users.
 */
function withUnlinkedGate(requireAuth: RouteDeps<MusicRequestProvider>['guards']['requireAuth']) {
  const gated: typeof requireAuth = async function gatedRequireAuth(request, reply) {
    await requireAuth.call(this, request, reply, () => undefined);
    if (reply.sent) {
      return reply;
    }
    const user = request.authSession?.user;
    if (!user || (user.plexUserId !== null && user.plexUserId.length > 0)) {
      return undefined;
    }
    const readOnly = request.method === 'GET' || request.method === 'HEAD';
    if (readOnly && !UNLINKED_GATED_GET_ROUTES.has(request.routeOptions.url ?? '')) {
      return undefined;
    }
    return reply.code(409).send({ error: TRACKSEERR_UNLINKED_MESSAGE, code: 'music_unlinked' });
  };
  return gated;
}

async function registerTrackseerrRoutesGated(
  app: FastifyInstance,
  deps: RouteDeps<MusicRequestProvider>,
): Promise<void> {
  const { client: trackseerr, guards, issueProviders } = deps;
  if (!trackseerr) {
    throw new Error('TrackSeerr routes need the TrackSeerr client');
  }
  const { requireAuth, requireCsrf } = guards;

  await registerTrackseerrAccountRoutes(app, deps);

  // --- TrackSeerr (Music) ---

  app.get<{ Querystring: { feed?: string; q?: string; type?: string } }>(
    '/api/requests/music',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const feedParsed = MusicFeedSchema.safeParse(request.query.feed ?? 'trending');
      const feed = feedParsed.success ? feedParsed.data : 'trending';
      const typeParsed = MusicItemTypeSchema.safeParse(request.query.type ?? 'album');
      const type = typeParsed.success ? typeParsed.data : 'album';
      const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';

      try {
        const result = await trackseerr.discover(authSession.user, { feed, query, type });
        return MusicDiscoverResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr music discovery',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.post(
    '/api/requests/music',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const parsed = CreateMusicRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid music request payload' });
      }

      try {
        const created = await trackseerr.createRequest(authSession.user, parsed.data);
        return reply.code(201).send(CreateMusicRequestResponseSchema.parse(created));
      } catch (err) {
        if (err instanceof TrackseerrHttpError && err.status === 409) {
          request.log.info(
            { upstreamStatus: err.status, err: err.message },
            'TrackSeerr refused music request: already present or requested',
          );
          return reply
            .code(409)
            .send({ error: 'This track is already available or has already been requested' });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to submit TrackSeerr music request',
        );
        return reply.code(502).send({ error: 'Unable to submit music request' });
      }
    },
  );

  app.post(
    '/api/requests/music/requests/batch',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }

      const parsed = CreateMusicBatchRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid batch request' });
      }

      try {
        const created = await trackseerr.createBatchRequest(
          authSession.user,
          parsed.data.requests,
        );
        return reply.code(201).send(CreateMusicBatchResponseSchema.parse(created));
      } catch (err) {
        if (
          err instanceof TrackseerrHttpError &&
          (err.status === 403 || err.status === 429)
        ) {
          return reply.code(429).send({ error: 'Request quota reached' });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to submit TrackSeerr batch music request',
        );
        return reply.code(502).send({ error: 'Unable to submit music request' });
      }
    },
  );

  app.get(
    '/api/requests/music/for-me',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        const result = await trackseerr.discoverForMe(authSession.user);
        return MusicForMeResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr personalized rows',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.get<{ Params: { key: string }; Querystring: { offset?: string; limit?: string } }>(
    '/api/requests/music/for-me/rows/:key',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const key = request.params.key;
      if (!/^[a-z0-9_:-]{1,80}$/i.test(key)) {
        return reply.code(400).send({ error: 'Invalid row key' });
      }
      const rawOffset = request.query.offset;
      const rawLimit = request.query.limit;
      const offset = rawOffset === undefined || rawOffset === '' ? 0 : Number(rawOffset);
      const limit = rawLimit === undefined || rawLimit === '' ? 20 : Number(rawLimit);
      if (!Number.isInteger(offset) || offset < 0) {
        return reply.code(400).send({ error: 'Invalid offset' });
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        return reply.code(400).send({ error: 'Invalid limit' });
      }
      try {
        const result = await trackseerr.getForMeRowPage(
          authSession.user,
          key,
          offset,
          limit,
        );
        return MusicForMeRowPageSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr personalized row page',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.get<{ Querystring: { path?: string } }>(
    '/api/requests/music/cover',
    {
      preHandler: [requireAuth],
      config: {
        rateLimit: false,
      },
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const coverPath = typeof request.query.path === 'string' ? request.query.path : '';
      try {
        const cover = await trackseerr.fetchCover(authSession.user, coverPath);
        if (!cover) {
          return reply.code(404).send({ error: 'Cover not found' });
        }
        return reply
          .code(200)
          .header('Content-Type', cover.contentType)
          .header('Cache-Control', 'private, max-age=3600')
          .header('X-Content-Type-Options', 'nosniff')
          .send(cover.buffer);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to proxy TrackSeerr music cover',
        );
        return reply.code(502).send({ error: 'Unable to load music cover' });
      }
    },
  );

  app.get<{ Params: { kind?: string; id?: string } }>(
    '/api/requests/music/detail/:kind/:id',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const kind = request.params.kind;
      const id = request.params.id ?? '';
      if (kind !== 'album' && kind !== 'artist') {
        return reply.code(400).send({ error: 'Invalid detail kind' });
      }
      try {
        const detail = await trackseerr.getDetail(authSession.user, kind, id);
        if (!detail) {
          return reply.code(404).send({ error: 'Detail not found' });
        }
        return MusicDetailResponseSchema.parse(detail);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr detail',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.get<{ Querystring: { discoveryId?: string; libraryArtistId?: string } }>(
    '/api/requests/music/artist-profile',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const { discoveryId, libraryArtistId } = request.query;
      const hasDiscovery = typeof discoveryId === 'string' && discoveryId.trim().length > 0;
      const hasLibrary = typeof libraryArtistId === 'string' && libraryArtistId.trim().length > 0;
      if (hasDiscovery === hasLibrary) {
        return reply
          .code(400)
          .send({ error: 'Provide exactly one of discoveryId or libraryArtistId' });
      }
      try {
        const profile = await trackseerr.getArtistProfile(
          authSession.user,
          hasDiscovery ? { discoveryId: discoveryId ?? '' } : { libraryArtistId: libraryArtistId ?? '' },
        );
        if (!profile) {
          return reply.code(404).send({ error: 'Artist profile not found' });
        }
        return MusicArtistProfileSchema.parse(profile);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr artist profile',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.get<{ Querystring: { page?: string; pageSize?: string } }>(
    '/api/requests/music/requests',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const rawPage = request.query.page;
      const rawPageSize = request.query.pageSize;
      const paged = rawPage !== undefined || rawPageSize !== undefined;
      const page = parseDigits(rawPage) ?? 1;
      const pageSize = parseDigits(rawPageSize) ?? 20;
      try {
        const result = await trackseerr.listRequests(
          authSession.user,
          paged ? { page: Math.max(page, 1), pageSize: Math.min(Math.max(pageSize, 1), 100) } : {},
        );
        return MusicRequestsListResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr requests',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.delete<{ Params: { id?: string } }>(
    '/api/requests/music/requests/:id',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const requestId = request.params.id ?? '';
      try {
        return await trackseerr.deleteRequest(authSession.user, requestId);
      } catch (err) {
        if (
          err instanceof TrackseerrForbiddenError ||
          (err instanceof Error && err.message === 'Not allowed to remove this request')
        ) {
          return reply.code(403).send({ error: 'Not allowed to remove this request' });
        }
        if (err instanceof Error && err.message === 'Invalid request ID') {
          return reply.code(400).send({ error: 'Invalid request ID' });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to delete TrackSeerr request',
        );
        return reply.code(502).send({ error: 'Unable to delete music request' });
      }
    },
  );

  app.get<{ Querystring: { q?: string } }>(
    '/api/requests/music/search',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';
      try {
        const result = await trackseerr.searchUnified(authSession.user, query);
        return MusicUnifiedSearchResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to search TrackSeerr music',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.get(
    '/api/requests/music/for-me/layout',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        const result = await trackseerr.getLayout(authSession.user);
        return MusicLayoutResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr layout',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.put(
    '/api/requests/music/for-me/layout',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = UpdateMusicLayoutRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid layout payload' });
      }
      try {
        const result = await trackseerr.updateLayout(authSession.user, parsed.data);
        return MusicLayoutResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to update TrackSeerr layout',
        );
        return reply.code(502).send({ error: 'Unable to update layout' });
      }
    },
  );

  app.post(
    '/api/requests/music/for-me/refresh',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        return await trackseerr.refreshForMe(authSession.user);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to refresh TrackSeerr personalized rows',
        );
        return reply.code(502).send({ error: 'Unable to refresh personalized rows' });
      }
    },
  );

  app.get(
    '/api/requests/music/playlists',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        const result = await trackseerr.listPlaylists(authSession.user);
        return MusicPlaylistsResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr playlists',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.post(
    '/api/requests/music/playlists',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = CreateMusicPlaylistRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid playlist payload' });
      }
      try {
        const playlist = await trackseerr.createPlaylist(authSession.user, parsed.data);
        return reply.code(201).send({ playlist: MusicPlaylistSchema.parse(playlist) });
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to create TrackSeerr playlist',
        );
        return reply.code(502).send({ error: 'Unable to create playlist' });
      }
    },
  );

  app.put<{ Params: { id?: string } }>(
    '/api/requests/music/playlists/:id/enabled',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const playlistId = request.params.id ?? '';
      const parsed = ToggleMusicPlaylistRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid playlist toggle payload' });
      }
      try {
        const result = await trackseerr.setPlaylistEnabled(
          authSession.user,
          playlistId,
          parsed.data.enabled,
        );
        return reply.code(200).send(result);
      } catch (err) {
        if (err instanceof Error && err.message === 'Invalid playlist ID') {
          return reply.code(400).send({ error: 'Invalid playlist ID' });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to toggle TrackSeerr playlist',
        );
        return reply.code(502).send({ error: 'Unable to update playlist' });
      }
    },
  );

  app.delete<{ Params: { id?: string } }>(
    '/api/requests/music/playlists/:id',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const playlistId = request.params.id ?? '';
      try {
        const result = await trackseerr.deletePlaylist(authSession.user, playlistId);
        return reply.code(200).send(result);
      } catch (err) {
        if (err instanceof Error && err.message === 'Invalid playlist ID') {
          return reply.code(400).send({ error: 'Invalid playlist ID' });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to delete TrackSeerr playlist',
        );
        return reply.code(502).send({ error: 'Unable to delete playlist' });
      }
    },
  );

  app.get<{ Params: { id?: string } }>(
    '/api/requests/music/playlists/:id/tracks',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const playlistId = request.params.id ?? '';
      try {
        const result = await trackseerr.getPlaylistTracks(authSession.user, playlistId);
        return MusicPlaylistTracksResponseSchema.parse(result);
      } catch (err) {
        if (err instanceof Error && err.message === 'Invalid playlist ID') {
          return reply.code(400).send({ error: 'Invalid playlist ID' });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr playlist tracks',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.get(
    '/api/requests/music/plex-playlists',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        // Query params are intentionally ignored: users only ever see their own playlists.
        const result = await trackseerr.listPlexPlaylists(authSession.user);
        return PlexPlaylistsResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Plex playlists via TrackSeerr',
        );
        return reply.code(502).send({ error: 'Unable to load Plex playlists' });
      }
    },
  );

  app.get<{ Params: { ratingKey?: string } }>(
    '/api/requests/music/plex-playlists/:ratingKey/items',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const ratingKey = request.params.ratingKey ?? '';
      if (!/^[0-9]{1,20}$/.test(ratingKey)) {
        return reply.code(400).send({ error: 'Invalid playlist key' });
      }
      try {
        const result = await trackseerr.getPlexPlaylistItems(authSession.user, ratingKey);
        return PlexPlaylistItemsResponseSchema.parse(result);
      } catch (err) {
        if (err instanceof TrackseerrHttpError && err.status === 404) {
          return reply.code(404).send({ error: 'Playlist not found' });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Plex playlist items via TrackSeerr',
        );
        return reply.code(502).send({ error: 'Unable to load Plex playlist' });
      }
    },
  );

  // --- Tailored mixes (always scoped to the signed-in user) ---

  const MIX_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

  function mapMixError(err: unknown): { status: number; body: Record<string, string> } {
    if (err instanceof TrackseerrHttpError) {
      const message = err.message.toLowerCase();
      if (err.status === 409) {
        if (message.includes('listening history')) {
          return {
            status: 409,
            body: {
              error: 'Not enough listening history to build this mix yet',
              code: 'insufficient_history',
            },
          };
        }
        if (message.includes('already running')) {
          return {
            status: 409,
            body: { error: 'A generation is already running for this mix', code: 'already_running' },
          };
        }
        if (message.includes('limit')) {
          return {
            status: 409,
            body: { error: 'You have reached the maximum of 10 mixes', code: 'mix_limit' },
          };
        }
      }
      if (err.status === 429) {
        return {
          status: 429,
          body: {
            error: 'This mix was generated recently; try again in a few minutes',
            code: 'cooldown',
          },
        };
      }
      if (err.status === 422) {
        return { status: 400, body: { error: 'Invalid mix', code: 'invalid' } };
      }
      if (err.status === 404) {
        return { status: 404, body: { error: 'Mix not found' } };
      }
    }
    return { status: 502, body: { error: 'Unable to reach TrackSeerr' } };
  }

  type MixRouteContext = {
    readonly user: NonNullable<FastifyRequest['authSession']>['user'];
    readonly id: string;
  };

  function mixContext(
    request: FastifyRequest<{ Params: { id?: string } }>,
    reply: FastifyReply,
  ): MixRouteContext | null {
    const authSession = request.authSession;
    if (!authSession) {
      void reply.code(401).send({ error: 'Authentication required' });
      return null;
    }
    const id = request.params.id ?? '';
    if (!MIX_ID_RE.test(id)) {
      void reply.code(400).send({ error: 'Invalid mix ID' });
      return null;
    }
    return { user: authSession.user, id };
  }

  function sendMixError(
    request: FastifyRequest,
    reply: FastifyReply,
    err: unknown,
    action: string,
  ): FastifyReply {
    const mapped = mapMixError(err);
    request.log.warn(
      {
        err: err instanceof Error ? err.message : 'Unknown error',
        upstreamStatus: err instanceof TrackseerrHttpError ? err.status : undefined,
      },
      `Failed to ${action} TrackSeerr mix`,
    );
    return reply.code(mapped.status).send(mapped.body);
  }

  const MIX_UNCONFIGURED = { error: 'TrackSeerr is not configured' };
  const mixActionRateLimit = { rateLimit: { max: 20, timeWindow: '1 minute' } };

  app.get(
    '/api/requests/music/mixes',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        const result = await trackseerr.listMixes(authSession.user);
        return MusicMixesResponseSchema.parse(result);
      } catch (err) {
        return sendMixError(request, reply, err, 'list');
      }
    },
  );

  app.post(
    '/api/requests/music/mixes',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = CreateMusicMixRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid mix', code: 'invalid' });
      }
      try {
        const mix = await trackseerr.createMix(authSession.user, parsed.data);
        return reply.code(201).send(MusicMixSchema.parse(mix));
      } catch (err) {
        if (isTrackseerrUnconfigured(err)) {
          return reply.code(503).send(MIX_UNCONFIGURED);
        }
        return sendMixError(request, reply, err, 'create');
      }
    },
  );

  app.put<{ Params: { id?: string } }>(
    '/api/requests/music/mixes/:id',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const ctx = mixContext(request, reply);
      if (!ctx) {
        return reply;
      }
      const parsed = UpdateMusicMixRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid mix', code: 'invalid' });
      }
      try {
        const mix = await trackseerr.updateMix(ctx.user, ctx.id, parsed.data);
        return reply.code(200).send(MusicMixSchema.parse(mix));
      } catch (err) {
        if (isTrackseerrUnconfigured(err)) {
          return reply.code(503).send(MIX_UNCONFIGURED);
        }
        return sendMixError(request, reply, err, 'update');
      }
    },
  );

  app.delete<{ Params: { id?: string } }>(
    '/api/requests/music/mixes/:id',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const ctx = mixContext(request, reply);
      if (!ctx) {
        return reply;
      }
      try {
        await trackseerr.deleteMix(ctx.user, ctx.id);
        return reply.code(204).send();
      } catch (err) {
        if (isTrackseerrUnconfigured(err)) {
          return reply.code(503).send(MIX_UNCONFIGURED);
        }
        return sendMixError(request, reply, err, 'delete');
      }
    },
  );

  app.post<{ Params: { id?: string } }>(
    '/api/requests/music/mixes/:id/preview',
    { preHandler: [requireAuth, requireCsrf], config: mixActionRateLimit },
    async (request, reply) => {
      const ctx = mixContext(request, reply);
      if (!ctx) {
        return reply;
      }
      try {
        const result = await trackseerr.previewMix(ctx.user, ctx.id);
        return reply.code(200).send(MusicMixPreviewResponseSchema.parse(result));
      } catch (err) {
        if (isTrackseerrUnconfigured(err)) {
          return reply.code(503).send(MIX_UNCONFIGURED);
        }
        return sendMixError(request, reply, err, 'preview');
      }
    },
  );

  app.post<{ Params: { id?: string } }>(
    '/api/requests/music/mixes/:id/generate',
    { preHandler: [requireAuth, requireCsrf], config: mixActionRateLimit },
    async (request, reply) => {
      const ctx = mixContext(request, reply);
      if (!ctx) {
        return reply;
      }
      try {
        const result = await trackseerr.generateMix(ctx.user, ctx.id);
        return reply.code(202).send(MusicMixGenerateResponseSchema.parse(result));
      } catch (err) {
        if (isTrackseerrUnconfigured(err)) {
          return reply.code(503).send(MIX_UNCONFIGURED);
        }
        return sendMixError(request, reply, err, 'generate');
      }
    },
  );

  app.get<{ Params: { id?: string } }>(
    '/api/requests/music/mixes/:id/result',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const ctx = mixContext(request, reply);
      if (!ctx) {
        return reply;
      }
      try {
        const result = await trackseerr.getMixResult(ctx.user, ctx.id);
        return MusicMixResultResponseSchema.parse(result);
      } catch (err) {
        if (isTrackseerrUnconfigured(err)) {
          return reply.code(503).send(MIX_UNCONFIGURED);
        }
        return sendMixError(request, reply, err, 'fetch result of');
      }
    },
  );

  app.get(
    '/api/requests/music/account',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        const result = await trackseerr.getAccountSummary(authSession.user);
        return MusicAccountResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr account summary',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  // --- TrackSeerr Concerts & Issues ---

  app.get(
    '/api/requests/music/concerts/near-me',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        const result = await trackseerr.getConcertsNearMe(authSession.user);
        return TrackseerrConcertsResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr concerts near me',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.get(
    '/api/requests/music/concerts/saved',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        const result = await trackseerr.getSavedConcerts(authSession.user);
        return TrackseerrConcertsResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch saved TrackSeerr concerts',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.get<{ Querystring: { name?: string } }>(
    '/api/requests/music/concerts/artist',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const name = typeof request.query.name === 'string' ? request.query.name.trim() : '';
      if (name.length < 1 || name.length > 200) {
        return reply.code(400).send({ error: 'Artist name must be 1-200 characters' });
      }
      try {
        const result = await trackseerr.listArtistConcerts(name, authSession.user);
        return TrackseerrConcertsResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr artist concerts',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.get<{ Params: { eventId?: string } }>(
    '/api/requests/music/concerts/:eventId/calendar.ics',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const eventId = request.params.eventId ?? '';
      if (!/^[A-Za-z0-9_.:-]{1,120}$/.test(eventId)) {
        return reply.code(400).send({ error: 'Invalid event ID' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        const calendar = await trackseerr.fetchShowCalendar(eventId, authSession.user);
        const safeName = calendar.filename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) || 'show.ics';
        return reply
          .header('Content-Type', 'text/calendar; charset=utf-8')
          .header('Content-Disposition', `attachment; filename="${safeName}"`)
          .header('X-Content-Type-Options', 'nosniff')
          .send(calendar.body);
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Invalid ')) {
          return reply.code(400).send({ error: err.message });
        }
        if (err instanceof TrackseerrHttpError && err.status === 404) {
          return reply.code(404).send({ error: 'Show not found' });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr show calendar',
        );
        return reply.code(502).send({ error: 'Unable to fetch calendar file' });
      }
    },
  );

  app.get<{
    Querystring: { artist?: string; album?: string; releaseGroupMbid?: string; artistMbid?: string };
  }>(
    '/api/requests/music/store-links',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const releaseGroupMbid =
        typeof request.query.releaseGroupMbid === 'string' ? request.query.releaseGroupMbid.trim() : '';
      if (releaseGroupMbid.length > 0 && !uuid.test(releaseGroupMbid)) {
        return reply.code(400).send({ error: 'Release group id must be a UUID' });
      }
      const artistMbid =
        typeof request.query.artistMbid === 'string' ? request.query.artistMbid.trim() : '';
      if (artistMbid.length > 0 && !uuid.test(artistMbid)) {
        return reply.code(400).send({ error: 'Artist id must be a UUID' });
      }
      const artist = typeof request.query.artist === 'string' ? request.query.artist.trim() : '';
      if (artist.length > 300 || (artist.length < 1 && releaseGroupMbid.length === 0)) {
        return reply.code(400).send({ error: 'Artist must be 1-300 characters' });
      }
      const album = typeof request.query.album === 'string' ? request.query.album.trim() : '';
      if (album.length > 300) {
        return reply.code(400).send({ error: 'Album must be at most 300 characters' });
      }
      try {
        const result = await trackseerr.getStoreLinks(
          {
            ...(artist.length > 0 ? { artist } : {}),
            ...(album.length > 0 ? { album } : {}),
            ...(releaseGroupMbid.length > 0 ? { releaseGroupMbid } : {}),
            ...(artistMbid.length > 0 ? { artistMbid } : {}),
          },
          authSession.user,
        );
        return TrackseerrStoreLinksResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr store links',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.put<{ Params: { eventId?: string } }>(
    '/api/requests/music/concerts/saved/:eventId',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        return await trackseerr.saveConcert(request.params.eventId ?? '', authSession.user);
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Invalid ')) {
          return reply.code(400).send({ error: err.message });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to save TrackSeerr concert',
        );
        return reply.code(502).send({ error: 'Unable to save concert' });
      }
    },
  );

  app.delete<{ Params: { eventId?: string } }>(
    '/api/requests/music/concerts/saved/:eventId',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        return await trackseerr.unsaveConcert(request.params.eventId ?? '', authSession.user);
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Invalid ')) {
          return reply.code(400).send({ error: err.message });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to unsave TrackSeerr concert',
        );
        return reply.code(502).send({ error: 'Unable to unsave concert' });
      }
    },
  );

  app.get(
    '/api/requests/music/issues',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      try {
        const result = await trackseerr.listIssues(authSession.user);
        return TrackseerrIssuesResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr issues',
        );
        return reply.code(502).send({ error: 'Unable to reach TrackSeerr' });
      }
    },
  );

  app.post(
    '/api/requests/music/issues',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = CreateTrackseerrIssueSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid issue payload' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        const created = await trackseerr.createIssue(parsed.data, authSession.user);
        return reply.code(201).send(TrackseerrIssueItemSchema.parse(created));
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to create TrackSeerr issue',
        );
        return reply.code(502).send({ error: 'Unable to create issue' });
      }
    },
  );

  // --- TrackSeerr issue threads ---

  app.get<{ Params: { id: string } }>(
    '/api/requests/music/issues/:id/comments',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!MUSIC_ISSUE_ID_RE.test(request.params.id)) {
        return reply.code(400).send({ error: 'Invalid issue id' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        const thread = await threadedIssueProvider(issueProviders, 'trackseerr').thread(authSession.user, request.params.id);
        return IssueThreadResponseSchema.parse(thread);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch TrackSeerr issue thread',
        );
        const mapped = mapIssueError(err);
        return reply.code(mapped.code).send({ error: mapped.error });
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/requests/music/issues/:id/comments',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!MUSIC_ISSUE_ID_RE.test(request.params.id)) {
        return reply.code(400).send({ error: 'Invalid issue id' });
      }
      const parsed = AddIssueCommentRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid comment payload' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        const comment = await threadedIssueProvider(issueProviders, 'trackseerr').comment(
          authSession.user,
          request.params.id,
          parsed.data.body,
        );
        return reply.code(201).send(IssueCommentSchema.parse(comment));
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to add TrackSeerr issue comment',
        );
        const mapped = mapIssueError(err);
        return reply.code(mapped.code).send({ error: mapped.error });
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/requests/music/issues/:id/status',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!MUSIC_ISSUE_ID_RE.test(request.params.id)) {
        return reply.code(400).send({ error: 'Invalid issue id' });
      }
      const parsed = UpdateIssueStatusRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid status payload' });
      }
      if (!trackseerr.isConfigured) {
        return reply.code(503).send({ error: 'TrackSeerr is not configured' });
      }
      try {
        const thread = await threadedIssueProvider(issueProviders, 'trackseerr').setStatus(
          authSession.user,
          request.params.id,
          parsed.data.status,
        );
        return IssueThreadResponseSchema.parse(thread);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to update TrackSeerr issue status',
        );
        const mapped = mapIssueError(err);
        return reply.code(mapped.code).send({ error: mapped.error });
      }
    },
  );

}
