import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  PeopleSearchQuerySchema,
  PeopleSearchResponseSchema,
  PersonPageSchema,
} from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { PeopleService } from '../services/people/index.js';
import { errorMessage, requireSession } from './shared.js';

export interface PeopleRoutesOptions {
  readonly db: Database.Database;
  readonly people: PeopleService;
  readonly sessionSecret?: string;
}

const SOURCE_ID_RE = /^[a-z][a-z0-9_-]{0,39}$/;

/** Registers authenticated People search and person detail routes under `/api/people/*`. */
export async function registerPeopleRoutes(
  app: FastifyInstance,
  opts: PeopleRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get(
    '/api/people/search',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const parsedQuery = PeopleSearchQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send({ error: 'Invalid people search query' });
      }

      try {
        const result = await opts.people.search(authSession.user, parsedQuery.data.q);
        void reply.header('Cache-Control', 'private, no-store');
        return PeopleSearchResponseSchema.parse(result);
      } catch (err) {
        request.log.warn({ errMessage: errorMessage(err) }, 'Failed to search people');
        return reply.code(502).send({ error: 'Unable to search people' });
      }
    },
  );

  app.get<{ Params: { sourceId: string; id: string } }>(
    '/api/people/:sourceId/:id',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;

      const { sourceId, id } = request.params;
      if (!SOURCE_ID_RE.test(sourceId) || id.length < 1 || id.length > 300) {
        return reply.code(400).send({ error: 'Invalid person identifier' });
      }

      try {
        const result = await opts.people.getPerson(authSession.user, sourceId, id);
        if (result === null) {
          return reply.code(404).send({ error: 'Person not found' });
        }
        void reply.header('Cache-Control', 'private, no-store');
        return PersonPageSchema.parse(result);
      } catch (err) {
        request.log.warn({ errMessage: errorMessage(err) }, 'Failed to load person');
        return reply.code(502).send({ error: 'Unable to load person' });
      }
    },
  );
}
