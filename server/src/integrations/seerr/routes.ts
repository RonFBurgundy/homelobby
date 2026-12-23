import type { FastifyInstance } from 'fastify';
import {
  isDiscoverNetworkId,
  isDiscoverStudioId,
  SeerrHttpError,
  SeerrNetworkNotAllowedError,
  SeerrStudioNotAllowedError,
} from '../../providers/seerr.js';
import {
  CreateMediaRequestResponseSchema,
  CreateMediaRequestSchema,
  AddIssueCommentRequestSchema,
  CreateSeerrIssueRequestSchema,
  IssueCommentSchema,
  IssueThreadResponseSchema,
  UpdateIssueStatusRequestSchema,
  MediaFeedSchema,
  MediaRequestTypeSchema,
  SeerrDiscoverResponseSchema,
  SeerrGenresResponseSchema,
  SeerrNetworkMediaResponseSchema,
  SeerrNetworksResponseSchema,
  SeerrStudioMediaResponseSchema,
  SeerrStudiosResponseSchema,
  SeerrHomeResponseSchema,
  SeerrIssuesListResponseSchema,
  SeerrWatchlistResponseSchema,
  SeerrCollectionSchema,
  SeerrMediaDetailSchema,
  SeerrPersonDetailSchema,
  SeerrRequestRecordSchema,
  SeerrRequestsListResponseSchema,
  UpdateSeerrRequestSeasonsSchema,
} from '@homelobby/shared';
import {
  mapIssueError,
} from '../../services/issues/index.js';
import { parseRequestIdParam, threadedIssueProvider } from '../../routes/shared.js';
import type { MediaRequestProvider } from '../../providers/index.js';
import { MediaBackendRefusal } from '../../services/mediaBackends/types.js';
import { createSeerrMediaBackend } from '../../services/mediaBackends/sources/seerr.js';
import type { RouteDeps } from '../types.js';
import { registerSeerrAccountRoutes } from './accountRoutes.js';

/**
 * Seerr (movies and TV) request routes under `/api/requests/media`, plus the issue-thread aliases.
 * Registered by the Seerr descriptor's `registerRoutes`; URLs, guards and payloads are unchanged.
 */
export async function registerSeerrRoutes(
  app: FastifyInstance,
  deps: RouteDeps<MediaRequestProvider>,
): Promise<void> {
  const { client: seerr, guards, issueProviders, core } = deps;
  if (!seerr) {
    throw new Error('Seerr routes need the Seerr client');
  }
  const { requireAuth, requireCsrf } = guards;
  // Browse, detail, request, "my requests" and cancel go to the active media backend (Seerr unless
  // another configured backend outranks it); everything else on this page stays Seerr's.
  const seerrBackend = createSeerrMediaBackend(seerr);
  const media = () => core.mediaBackends.active() ?? seerrBackend;

  await registerSeerrAccountRoutes(app, deps);

  // --- Seerr (Movies & TV) ---

  app.get<{ Querystring: { feed?: string; q?: string; page?: string } }>(
    '/api/requests/media',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const feedParsed = MediaFeedSchema.safeParse(request.query.feed ?? 'trending');
      const feed = feedParsed.success ? feedParsed.data : 'trending';
      const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';
      const rawPage =
        typeof request.query.page === 'string' && /^\d+$/.test(request.query.page)
          ? Number.parseInt(request.query.page, 10)
          : 1;
      const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;

      try {
        const result = await media().discover({ feed, query, page });
        return SeerrDiscoverResponseSchema.parse(await core.mediaAvailability.overlayDiscover(result));
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error', backend: media().id },
          'Failed to fetch media discovery',
        );
        return reply.code(502).send({ error: `Unable to reach ${media().label}` });
      }
    },
  );

  app.post(
    '/api/requests/media',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const parsed = CreateMediaRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid media request payload' });
      }

      try {
        const created = await media().createRequest(authSession.user, parsed.data);
        return reply.code(201).send(CreateMediaRequestResponseSchema.parse(created));
      } catch (err) {
        if (err instanceof MediaBackendRefusal) {
          return reply.code(err.status).send({ error: err.message, code: err.code });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error', backend: media().id },
          'Failed to submit media request',
        );
        return reply.code(502).send({ error: 'Unable to submit media request' });
      }
    },
  );

  app.get(
    '/api/requests/media/home',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      try {
        const result = await media().discoverHome();
        return SeerrHomeResponseSchema.parse(await core.mediaAvailability.overlayHome(result));
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error', backend: media().id },
          'Failed to fetch media discovery home',
        );
        return reply.code(502).send({ error: `Unable to reach ${media().label}` });
      }
    },
  );

  app.get<{ Params: { mediaType: string; id: string } }>(
    '/api/requests/media/detail/:mediaType/:id',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const typeParsed = MediaRequestTypeSchema.safeParse(request.params.mediaType);
      const mediaId = parseRequestIdParam(request.params.id);
      if (!typeParsed.success || mediaId === null) {
        return reply.code(400).send({ error: 'Invalid media detail parameters' });
      }

      try {
        const detail = await media().getMediaDetail(typeParsed.data, mediaId);
        if (!detail) {
          return reply.code(404).send({ error: 'Media not found' });
        }
        return SeerrMediaDetailSchema.parse(await core.mediaAvailability.overlayDetail(detail));
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error', backend: media().id },
          'Failed to fetch media detail',
        );
        return reply.code(502).send({ error: `Unable to reach ${media().label}` });
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/requests/media/person/:id',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const personId = parseRequestIdParam(request.params.id);
      if (personId === null) {
        return reply.code(400).send({ error: 'Invalid person id' });
      }
      try {
        const person = await seerr.getPersonDetail(personId);
        if (!person) {
          return reply.code(404).send({ error: 'Person not found' });
        }
        return SeerrPersonDetailSchema.parse(await core.mediaAvailability.overlayPerson(person));
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr person detail',
        );
        return reply.code(502).send({ error: 'Unable to reach Seerr' });
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/requests/media/collection/:id',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const collectionId = parseRequestIdParam(request.params.id);
      if (collectionId === null) {
        return reply.code(400).send({ error: 'Invalid collection id' });
      }
      try {
        const collection = await seerr.getCollection(collectionId);
        if (!collection) {
          return reply.code(404).send({ error: 'Collection not found' });
        }
        return SeerrCollectionSchema.parse(await core.mediaAvailability.overlayCollection(collection));
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr collection',
        );
        return reply.code(502).send({ error: 'Unable to reach Seerr' });
      }
    },
  );

  app.get<{ Querystring: { filter?: string; take?: string; skip?: string } }>(
    '/api/requests/media/requests',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const filter =
        typeof request.query.filter === 'string' && request.query.filter.trim().length > 0
          ? request.query.filter.trim().slice(0, 40)
          : undefined;
      const take =
        typeof request.query.take === 'string' && /^\d+$/.test(request.query.take)
          ? Number.parseInt(request.query.take, 10)
          : undefined;
      const skip =
        typeof request.query.skip === 'string' && /^\d+$/.test(request.query.skip)
          ? Number.parseInt(request.query.skip, 10)
          : undefined;

      try {
        const result = await media().listRequests(authSession.user, {
          filter,
          take,
          skip,
        });
        return SeerrRequestsListResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error', backend: media().id },
          'Failed to fetch media requests',
        );
        return reply.code(502).send({ error: `Unable to reach ${media().label}` });
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/requests/media/requests/:id',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const requestId = parseRequestIdParam(request.params.id);
      if (requestId === null) {
        return reply.code(400).send({ error: 'Invalid request ID' });
      }

      try {
        return await media().deleteRequest(authSession.user, requestId);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        if (err instanceof MediaBackendRefusal) {
          return reply.code(err.status).send({ error: err.message, code: err.code });
        }
        if (message === 'Not allowed to cancel this request') {
          return reply.code(403).send({ error: message });
        }
        request.log.warn({ err: message, backend: media().id }, 'Failed to cancel media request');
        return reply.code(502).send({ error: 'Unable to cancel media request' });
      }
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/requests/media/requests/:id/seasons',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const requestId = parseRequestIdParam(request.params.id);
      if (requestId === null) {
        return reply.code(400).send({ error: 'Invalid request ID' });
      }
      const parsed = UpdateSeerrRequestSeasonsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid seasons' });
      }

      try {
        const updated = await seerr.updateRequestSeasons(
          authSession.user,
          requestId,
          parsed.data.seasons,
        );
        return SeerrRequestRecordSchema.parse(updated);
      } catch (err) {
        if (err instanceof SeerrHttpError && [400, 404, 409].includes(err.status)) {
          const messages: Record<number, string> = {
            400: 'Invalid request for this media',
            404: 'Request not found',
            409: 'Only pending requests can be changed',
          };
          return reply.code(err.status).send({ error: messages[err.status] });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to update Seerr request seasons',
        );
        return reply.code(502).send({ error: 'Unable to update media request' });
      }
    },
  );

  app.get<{ Params: { mediaType: string } }>(
    '/api/requests/media/genres/:mediaType',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const typeParsed = MediaRequestTypeSchema.safeParse(request.params.mediaType);
      if (!typeParsed.success) {
        return reply.code(400).send({ error: 'Invalid media type' });
      }

      try {
        const result = await seerr.listGenres(typeParsed.data);
        return SeerrGenresResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr media genres',
        );
        return reply.code(502).send({ error: 'Unable to reach Seerr' });
      }
    },
  );

  app.get<{ Params: { mediaType: string; genreId: string }; Querystring: { page?: string } }>(
    '/api/requests/media/genre/:mediaType/:genreId',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const typeParsed = MediaRequestTypeSchema.safeParse(request.params.mediaType);
      const genreId = parseRequestIdParam(request.params.genreId);
      if (!typeParsed.success || genreId === null) {
        return reply.code(400).send({ error: 'Invalid genre parameters' });
      }

      const rawPage =
        typeof request.query.page === 'string' && /^\d+$/.test(request.query.page)
          ? Number.parseInt(request.query.page, 10)
          : 1;
      const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;

      try {
        const result = await seerr.discoverByGenre(typeParsed.data, genreId, page);
        return SeerrDiscoverResponseSchema.parse(await core.mediaAvailability.overlayResults(result));
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr media by genre',
        );
        return reply.code(502).send({ error: 'Unable to reach Seerr' });
      }
    },
  );

  app.get(
    '/api/requests/media/networks',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      try {
        const networks = await seerr.listNetworks();
        return SeerrNetworksResponseSchema.parse({
          configured: seerr.isConfigured,
          networks,
        });
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr networks',
        );
        return reply.code(502).send({ error: 'Unable to reach Seerr' });
      }
    },
  );

  app.get<{ Params: { id: string }; Querystring: { page?: string } }>(
    '/api/requests/media/network/:id',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const networkId = parseRequestIdParam(request.params.id);
      if (networkId === null || !isDiscoverNetworkId(networkId)) {
        return reply.code(404).send({ error: 'Network not found' });
      }

      const rawPage =
        typeof request.query.page === 'string' && /^\d+$/.test(request.query.page)
          ? Number.parseInt(request.query.page, 10)
          : 1;
      if (!Number.isSafeInteger(rawPage) || rawPage < 1 || rawPage > 500) {
        return reply.code(400).send({ error: 'Invalid page' });
      }

      try {
        const result = await seerr.discoverNetwork(networkId, rawPage);
        return SeerrNetworkMediaResponseSchema.parse(await core.mediaAvailability.overlayResults(result));
      } catch (err) {
        if (err instanceof SeerrNetworkNotAllowedError) {
          return reply.code(404).send({ error: 'Network not found' });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr network media',
        );
        return reply.code(502).send({ error: 'Unable to reach Seerr' });
      }
    },
  );

  app.get(
    '/api/requests/media/studios',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      try {
        const studios = await seerr.listStudios();
        return SeerrStudiosResponseSchema.parse({
          configured: seerr.isConfigured,
          studios,
        });
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr studios',
        );
        return reply.code(502).send({ error: 'Unable to reach Seerr' });
      }
    },
  );

  app.get<{ Params: { id: string }; Querystring: { page?: string } }>(
    '/api/requests/media/studio/:id',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const studioId = parseRequestIdParam(request.params.id);
      if (studioId === null || !isDiscoverStudioId(studioId)) {
        return reply.code(404).send({ error: 'Studio not found' });
      }

      const rawPage =
        typeof request.query.page === 'string' && /^\d+$/.test(request.query.page)
          ? Number.parseInt(request.query.page, 10)
          : 1;
      if (!Number.isSafeInteger(rawPage) || rawPage < 1 || rawPage > 500) {
        return reply.code(400).send({ error: 'Invalid page' });
      }

      try {
        const result = await seerr.discoverStudio(studioId, rawPage);
        return SeerrStudioMediaResponseSchema.parse(await core.mediaAvailability.overlayResults(result));
      } catch (err) {
        if (err instanceof SeerrStudioNotAllowedError) {
          return reply.code(404).send({ error: 'Studio not found' });
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr studio media',
        );
        return reply.code(502).send({ error: 'Unable to reach Seerr' });
      }
    },
  );

  app.get(
    '/api/requests/media/watchlist',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      try {
        const result = await seerr.listWatchlist(authSession.user);
        reply.header('Cache-Control', 'private, max-age=60');
        return SeerrWatchlistResponseSchema.parse(await core.mediaAvailability.overlayWatchlist(result));
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr watchlist',
        );
        return reply.code(502).send({ error: 'Unable to reach Seerr' });
      }
    },
  );

  app.get(
    '/api/requests/media/issues',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      try {
        const result = await seerr.listMyIssues(authSession.user);
        return SeerrIssuesListResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr media issues',
        );
        return reply.code(502).send({ error: 'Unable to reach Seerr' });
      }
    },
  );

  app.post(
    '/api/requests/media/issues',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }

      const parsed = CreateSeerrIssueRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid issue payload' });
      }

      try {
        const created = await seerr.createIssue(authSession.user, parsed.data);
        return reply.code(201).send(created);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to submit Seerr media issue',
        );
        return reply.code(502).send({ error: 'Unable to submit issue' });
      }
    },
  );

  // --- Seerr issue threads (ownership enforced in the provider) ---

  app.get<{ Params: { id: string } }>(
    '/api/requests/media/issues/:id/comments',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const issueId = parseRequestIdParam(request.params.id);
      if (issueId === null) {
        return reply.code(400).send({ error: 'Invalid issue id' });
      }
      try {
        const thread = await threadedIssueProvider(issueProviders, 'seerr').thread(authSession.user, String(issueId));
        return IssueThreadResponseSchema.parse(thread);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to fetch Seerr issue thread',
        );
        const mapped = mapIssueError(err);
        return reply.code(mapped.code).send({ error: mapped.error });
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/requests/media/issues/:id/comments',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const issueId = parseRequestIdParam(request.params.id);
      if (issueId === null) {
        return reply.code(400).send({ error: 'Invalid issue id' });
      }
      const parsed = AddIssueCommentRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid comment payload' });
      }
      try {
        const comment = await threadedIssueProvider(issueProviders, 'seerr').comment(
          authSession.user,
          String(issueId),
          parsed.data.body,
        );
        return reply.code(201).send(IssueCommentSchema.parse(comment));
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to add Seerr issue comment',
        );
        const mapped = mapIssueError(err);
        return reply.code(mapped.code).send({ error: mapped.error });
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/requests/media/issues/:id/status',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const issueId = parseRequestIdParam(request.params.id);
      if (issueId === null) {
        return reply.code(400).send({ error: 'Invalid issue id' });
      }
      const parsed = UpdateIssueStatusRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid status payload' });
      }
      try {
        const thread = await threadedIssueProvider(issueProviders, 'seerr').setStatus(
          authSession.user,
          String(issueId),
          parsed.data.status,
        );
        return IssueThreadResponseSchema.parse(thread);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to update Seerr issue status',
        );
        const mapped = mapIssueError(err);
        return reply.code(mapped.code).send({ error: mapped.error });
      }
    },
  );

}
