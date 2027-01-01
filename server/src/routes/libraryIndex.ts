import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  type AuthUser,
  LibraryFormatsRequestSchema,
  LibraryFormatsResponseSchema,
  LibraryGenreItemsResponseSchema,
  LibraryGenresResponseSchema,
  LibraryItemResponseSchema,
  type LibraryItemResponse,
  libraryFormatItemsFromRequest,
} from '@homelobby/shared';
import type { FeatureGate } from '../services/features/visibility.js';
import {
  canSeeLibraryFormat,
  type LibraryTitleSourceRegistry,
  type LibraryIndexService,
  type ViewerLibraryLookup,
  type LibraryItemResolverRegistry,
} from '../services/libraryIndex/index.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { resolveBookSeries } from './books.js';
import { errorMessage } from './shared.js';

const ExternalIdParamSchema = z.string().min(1).max(200).regex(/^[A-Za-z0-9_.-]+$/);
const GenreParamSchema = z.string().trim().min(1).max(200);

export interface LibraryIndexRoutesOptions {
  readonly db: Database.Database;
  readonly libraryIndex: LibraryIndexService;
  readonly itemResolvers: LibraryItemResolverRegistry;
  readonly sources: LibraryTitleSourceRegistry;
  readonly lookupLibrary: ViewerLibraryLookup;
  readonly features?: FeatureGate;
  readonly sessionSecret?: string;
}

export async function registerLibraryIndexRoutes(
  app: FastifyInstance,
  opts: LibraryIndexRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  // POST only because the title list can exceed a sane query string; it reads, never mutates.
  app.post(
    '/api/library/formats',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const parsed = LibraryFormatsRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid request body' });
      }
      return LibraryFormatsResponseSchema.parse(
        opts.lookupLibrary(libraryFormatItemsFromRequest(parsed.data), request.authSession?.user),
      );
    },
  );

  app.get(
    '/api/library/genres',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request) => {
      const user = request.authSession?.user;
      return LibraryGenresResponseSchema.parse({
        genres: opts.libraryIndex
          .listGenres()
          .filter((g) => canSeeLibraryFormat(opts.sources, opts.features, g.format, user)),
      });
    },
  );

  app.get<{ Params: { genre: string } }>(
    '/api/library/genres/:genre',
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const parsed = GenreParamSchema.safeParse(request.params.genre);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid genre' });
      }
      const genre = parsed.data;
      return LibraryGenreItemsResponseSchema.parse({
        genre,
        items: opts.libraryIndex
          .itemsForGenre(genre)
          .filter((item) =>
            canSeeLibraryFormat(opts.sources, opts.features, item.format, request.authSession?.user),
          ),
      });
    },
  );

  // One route per registered resolver, with the source id as a literal path segment: the feature
  // guard matches prefixes against the registered route pattern, so a `:sourceId` parameter
  // would make every source indistinguishable and per-feature denials unenforceable.
  for (const resolver of opts.itemResolvers.list()) {
    const sourceId = resolver.sourceId;
    app.get<{ Params: { externalId: string } }>(
      `/api/library/items/${sourceId}/:externalId`,
      {
        preHandler: [requireAuth],
        config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      },
      async (request, reply) => {
        const externalId = ExternalIdParamSchema.safeParse(request.params.externalId);
        if (!externalId.success) {
          return reply.code(400).send({ error: 'Invalid library item reference' });
        }
        if (!resolver.isConfigured()) {
          return reply.code(404).send({ error: 'Library source not found' });
        }
        let resolved: LibraryItemResponse | null;
        try {
          resolved = await resolver.fetchById(externalId.data, {
            title: opts.libraryIndex.titleFor(sourceId, externalId.data),
          });
        } catch (err) {
          request.log.warn(
            { sourceId, err: errorMessage(err) },
            'Failed to fetch library item',
          );
          return reply.code(502).send({ error: 'Unable to reach the library source' });
        }
        if (!resolved) {
          return reply.code(404).send({ error: 'Library item not found' });
        }
        return LibraryItemResponseSchema.parse(enrichLibraryItem(resolved, opts.libraryIndex, opts.lookupLibrary, request.authSession?.user));
      },
    );
  }
}

/** Adds cross-format availability (other formats only) and ebook series, matching the list routes. */
function enrichLibraryItem(
  resolved: LibraryItemResponse,
  libraryIndex: LibraryIndexService,
  lookupLibrary: ViewerLibraryLookup,
  user: AuthUser | undefined,
): LibraryItemResponse {
  const { item } = resolved;
  const formats = lookupLibrary([{ title: item.title, authors: item.authors }], user);
  const libraryMatches = (formats.itemMatches[0] ?? []).filter((m) => m.format !== resolved.format);
  if (resolved.format === 'comic') {
    return { ...resolved, item: { ...resolved.item, libraryMatches } };
  }
  const present = (formats.itemResults[0] ?? []).includes(resolved.format === 'ebook' ? 'audiobook' : 'ebook');
  if (resolved.format === 'ebook') {
    const { seriesName, seriesPosition } = resolveBookSeries(
      resolved.item.seriesName,
      resolved.item.seriesPosition,
      libraryIndex.seriesByExternalId(resolved.sourceId).get(String(resolved.item.id)),
    );
    return {
      ...resolved,
      item: {
        ...resolved.item,
        ...(seriesName !== undefined ? { seriesName } : {}),
        ...(seriesPosition !== undefined ? { seriesPosition } : {}),
        hasAudiobook: present,
        libraryMatches,
      },
    };
  }
  return { ...resolved, item: { ...resolved.item, hasEbook: present, libraryMatches } };
}
