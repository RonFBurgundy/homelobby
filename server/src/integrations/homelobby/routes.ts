import type { FastifyInstance } from 'fastify';
import {
  BookDetailQuerySchema,
  BookDetailResponseSchema,
  BookDiscoverResponseSchema,
  BookRequestRecordSchema,
  BookRequestsListResponseSchema,
  BookSearchResponseSchema,
  BookSearchSortSchema,
  CreateBookRequestSchema,
  CreateLocalMediaIssueRequestSchema,
  LocalMediaIssueRecordSchema,
  LocalMediaIssuesResponseSchema,
  ShelfmarkStatusResponseSchema,
  UpdateLocalMediaIssueRequestSchema,
  type AuthUser,
  type BookRequestRecord,
} from '@homelobby/shared';
import {
  createBookRequest,
  listAllBookRequests,
  listAllBookRequestsPage,
  listBookRequestsForUser,
  listBookRequestsForUserPage,
  clearBookRequestHandoff,
  updateBookRequestFulfillment,
} from '../../db/bookRequests.js';
import {
  createMediaIssue,
  listMediaIssuesForUser,
  updateMediaIssueStatus,
} from '../../db/mediaIssues.js';
import { RequestCancelRefusal } from '../../services/requests/types.js';
import { findViewerRequest } from '../../services/requests/viewerRequest.js';
import {
  attachDownloads,
} from '../../services/bookDownloadProgress.js';
import {
  BOOKS_INTEGRATION,
  recordLocalRequest,
} from '../../services/quotas/index.js';
import {
  errorMessage,
  parseDigits,
  parseRequestIdParam,
  requireSession,
  resolveRequestScope,
  sendCoverResponse,
} from '../../routes/shared.js';
import type { BookDiscoverProvider, BookMetadataProvider } from '../../providers/index.js';
import {
  extractFulfilmentErrorStatus,
  isFallbackEligibleError,
  type BookFulfilmentBackend,
  type BookFulfilmentSubmitResult,
} from '../../services/bookFulfilment/types.js';
import type { RouteDeps } from '../types.js';
import { sendFeatureDisabled } from '../../services/features/visibility.js';
import { MEDIA_ART_RATE_LIMIT } from '../../security/rateLimit.js';

/** Users with a book request POST currently running (quota guard against parallel submits). */
const bookPostsInFlight = new Set<number>();

/** The Shelfmark-backed book tools the books routes call; supplied by the `homelobby` descriptor. */
export interface HomelobbyBookTools {
  readonly bookMetadata: BookMetadataProvider;
  readonly bookDiscover: BookDiscoverProvider;
}

/**
 * Home Lobby-owned book and audiobook request routes (`/api/requests/books`) and the local
 * book/audiobook issues. Registered by the `homelobby` descriptor's `registerRoutes`; URLs,
 * guards and payloads are unchanged.
 */
export async function registerHomelobbyRoutes(
  app: FastifyInstance,
  deps: RouteDeps & { readonly books: HomelobbyBookTools },
): Promise<void> {
  const { guards, quotas, core } = deps;
  const { db, bookReconciler, bookCancellation } = core;
  const { bookMetadata, bookDiscover } = deps.books;
  const { requireAuth, requireAdmin, requireCsrf } = guards;

  const pendingBackgroundFulfills = new Set<Promise<void>>();

  const stampOne = (viewer: AuthUser, record: BookRequestRecord): BookRequestRecord =>
    bookCancellation.stamp(viewer, [record])[0] ?? record;

  app.addHook('onClose', async () => {
    bookCancellation.abortAll();
    if (pendingBackgroundFulfills.size > 0) {
      await Promise.allSettled([...pendingBackgroundFulfills]);
    }
  });
  const booksAvailable = (): boolean =>
    core.features.isAvailable('books') || core.features.isAvailable('audiobooks');

  // --- Books & Audiobooks (Home Lobby Approval Gate + Optional Shelfmark) ---

  app.get(
    '/api/requests/books/discover',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      if (!booksAvailable()) {
        return BookDiscoverResponseSchema.parse({
          configured: false,
          provider: 'openlibrary',
          canRequest: false,
          rows: [],
          audiobookRows: [],
        });
      }
      try {
        const result = await bookDiscover.getDiscoverRows();
        return BookDiscoverResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: errorMessage(err) },
          'Failed to load books discover rows',
        );
        return reply.code(502).send({ error: 'Unable to load books discover right now' });
      }
    },
  );

  app.get<{ Querystring: { q?: string; sort?: string } }>(
    '/api/requests/books/search',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 120) : '';
      const sortParsed =
        typeof request.query.sort === 'string'
          ? BookSearchSortSchema.safeParse(request.query.sort)
          : null;
      const sort = sortParsed?.success ? sortParsed.data : undefined;
      if (!booksAvailable()) {
        return BookSearchResponseSchema.parse({
          query,
          source: 'openlibrary',
          results: [],
          configured: false,
        });
      }
      try {
        const result = await bookMetadata.search(query, sort);
        return BookSearchResponseSchema.parse(result);
      } catch (err) {
        request.log.warn(
          { err: errorMessage(err) },
          'Failed to search book metadata',
        );
        return reply.code(502).send({ error: 'Unable to search books right now' });
      }
    },
  );

  // The book window has no upstream detail; this is what it asks about the title it shows.
  app.get(
    '/api/requests/books/detail',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const query = BookDetailQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({ error: 'Invalid book detail parameters' });
      }
      const viewerRequest = await findViewerRequest(core.requestSources, {
        domain: 'books',
        viewer: authSession.user,
        target: {
          mediaType: query.data.kind === 'audiobook' ? 'audiobook' : 'book',
          externalIds: query.data.externalId ? [query.data.externalId] : [],
          ...(query.data.title !== undefined ? { title: query.data.title } : {}),
          ...(query.data.author !== undefined ? { authors: [query.data.author] } : {}),
        },
        features: core.features,
        log: request.log,
      });
      return BookDetailResponseSchema.parse({ viewerRequest });
    },
  );

  app.get<{ Querystring: { path?: string } }>(
    '/api/requests/books/cover',
    {
      preHandler: [requireAuth],
      config: {
        rateLimit: MEDIA_ART_RATE_LIMIT,
      },
    },
    async (request, reply) => {
      const coverPath = typeof request.query.path === 'string' ? request.query.path : '';
      try {
        const cover = await bookMetadata.fetchCover(coverPath);
        if (!cover) {
          return reply.code(404).send({ error: 'Cover not found' });
        }
        reply.header('X-Content-Type-Options', 'nosniff');
        return sendCoverResponse(request, reply, cover);
      } catch (err) {
        request.log.warn(
          { err: errorMessage(err) },
          'Failed to proxy Shelfmark book cover',
        );
        return reply.code(502).send({ error: 'Unable to load book cover' });
      }
    },
  );

  app.get(
    '/api/requests/books/shelfmark-status',
    {
      preHandler: [requireAuth, requireAdmin],
    },
    async (_request, reply) => {
      try {
        const status = await bookMetadata.getStatus();
        return ShelfmarkStatusResponseSchema.parse(status);
      } catch (err) {
        return reply.code(502).send({
          error: err instanceof Error ? 'Unable to load Shelfmark status' : 'Unable to load Shelfmark status',
        });
      }
    },
  );

  app.get<{ Querystring: { limit?: string; offset?: string; scope?: string } }>(
    '/api/requests/books',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const scope = resolveRequestScope(request.query.scope, authSession.user.role);
      const rawLimit = request.query.limit;
      const rawOffset = request.query.offset;
      const paged = rawLimit !== undefined || rawOffset !== undefined;
      let rawRequests: BookRequestRecord[];
      let hasMore = false;
      if (paged) {
        const limit = Math.min(Math.max(parseDigits(rawLimit) ?? 20, 1), 100);
        const offset = parseDigits(rawOffset) ?? 0;
        const pageResult =
          scope === 'all'
            ? listAllBookRequestsPage(db, limit, offset, authSession.user.id)
            : listBookRequestsForUserPage(db, authSession.user, limit, offset);
        rawRequests = pageResult.requests;
        hasMore = pageResult.hasMore;
      } else {
        rawRequests =
          scope === 'all'
            ? listAllBookRequests(db, 100, authSession.user.id)
            : listBookRequestsForUser(db, authSession.user);
      }
      const reconciled = await bookReconciler.reconcile(rawRequests);
      let requests = reconciled;
      if (reconciled.some((r) => r.status === 'approved')) {
        try {
          const queue = await bookMetadata.getStatus();
          if (queue.configured && queue.reachable) {
            requests = attachDownloads(reconciled, queue.items);
          }
        } catch (err) {
          request.log.warn(
            { err: errorMessage(err) },
            'Failed to load Shelfmark queue for book download progress',
          );
        }
      }
      return BookRequestsListResponseSchema.parse({
        scope,
        requests: bookCancellation.stamp(authSession.user, requests),
        hasMore,
        shelfmarkUrl: authSession.user.role === 'admin' ? bookMetadata.shelfmarkUrl : null,
      });
    },
  );

  app.post(
    '/api/requests/books',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const parsed = CreateBookRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid book request payload' });
      }
      const kindFeature = parsed.data.kind === 'audiobook' ? 'audiobooks' : 'books';
      if (!core.features.canUse([kindFeature], authSession.user)) {
        return sendFeatureDisabled(reply);
      }
      const quota = quotas?.check(authSession.user, 'books', parsed.data.kind);
      if (quota && !quota.ok) {
        return reply.code(429).send({ error: quota.message });
      }
      // One book POST per user at a time: the quota is only enforced against
      // requests that already exist, so parallel POSTs would all pass the check.
      if (bookPostsInFlight.has(authSession.user.id)) {
        return reply.code(429).send({ error: 'Another request is in progress' });
      }
      bookPostsInFlight.add(authSession.user.id);
      try {
        const hasCustomNote = parsed.data.note.trim().length > 0;
        const candidates = core.bookFulfilment.candidates(parsed.data.kind);

        if (candidates.length === 0) {
          const created = db.transaction(() => {
            const maxIdBefore =
              db.prepare<[], { m: number | null }>('SELECT MAX(id) AS m FROM book_requests').get()
                ?.m ?? 0;
            const record = createBookRequest(db, authSession.user, parsed.data);
            if (record.id > maxIdBefore) {
              recordLocalRequest(db, {
                integration: BOOKS_INTEGRATION,
                kind: parsed.data.kind,
                userId: authSession.user.id,
              });
            }
            return record;
          })();
          core.upstreamCaches?.invalidateRecentRequests();
          return reply.code(201).send({
            request: BookRequestRecordSchema.parse(stampOne(authSession.user, created)),
          });
        }

        let acceptedBackend: BookFulfilmentBackend | null = null;
        let submitted: BookFulfilmentSubmitResult | null = null;

        for (let i = 0; i < candidates.length; i += 1) {
          const backend = candidates[i];
          if (!backend) continue;
          try {
            submitted = await bookCancellation.submit(backend, () =>
              backend.submit(authSession.user, parsed.data, { log: request.log }),
            );
            acceptedBackend = backend;
            break;
          } catch (err) {
            const nextBackend = candidates[i + 1];
            const status = extractFulfilmentErrorStatus(err);
            if (nextBackend && isFallbackEligibleError(err)) {
              request.log.warn(
                {
                  backend: backend.id,
                  nextBackend: nextBackend.id,
                  kind: parsed.data.kind,
                  status,
                  err: errorMessage(err),
                },
                'Book fulfilment backend failed; falling back to next configured backend',
              );
              continue;
            }
            request.log.warn(
              {
                backend: backend.id,
                kind: parsed.data.kind,
                status,
                err: errorMessage(err),
              },
              'Failed to submit book request to fulfilment backend',
            );
            return reply
              .code(502)
              .send({ error: `Unable to submit book request to ${backend.label}` });
          }
        }

        if (!acceptedBackend || !submitted) {
          return reply.code(502).send({ error: 'Unable to submit book request' });
        }

        // Re-check synchronously right before the insert: the ledger may have
        // moved while the upstream call was in flight.
        const recheck = quotas?.check(authSession.user, 'books', parsed.data.kind);
        if (recheck && !recheck.ok) {
          return reply.code(429).send({ error: recheck.message });
        }

        const chosenBackend = acceptedBackend;
        const submitResult = submitted;
        const { record: created, isNew } = db.transaction(() => {
          const maxIdBefore =
            db.prepare<[], { m: number | null }>('SELECT MAX(id) AS m FROM book_requests').get()
              ?.m ?? 0;
          const record = createBookRequest(
            db,
            authSession.user,
            { ...parsed.data, note: hasCustomNote ? parsed.data.note : submitResult.note },
            {
              ...(submitResult.status !== undefined ? { status: submitResult.status } : {}),
              fulfilment: { backend: chosenBackend.id, ref: submitResult.ref },
            },
          );
          const inserted = record.id > maxIdBefore;
          // createBookRequest returns an existing open request for a duplicate
          // title; only a genuinely new row counts against the quota.
          if (inserted) {
            recordLocalRequest(db, {
              integration: BOOKS_INTEGRATION,
              kind: parsed.data.kind,
              userId: authSession.user.id,
            });
          }
          return { record, isNew: inserted };
        })();

        if (isNew && submitResult.finish) {
          const finish = submitResult.finish;
          const controller = new AbortController();
          bookCancellation.trackFulfilment(created.id, controller);
          const recordFailureNote = (failureSuffix: string): void => {
            try {
              if (db.open) {
                // The hand-off did not go through, so the user can still withdraw the request.
                clearBookRequestHandoff(db, created.id);
                updateBookRequestFulfillment(db, created.id, {
                  note: hasCustomNote
                    ? `${parsed.data.note.trim()} [${failureSuffix}]`
                    : failureSuffix,
                });
                core.upstreamCaches?.invalidateRecentRequests();
              }
            } catch (dbErr) {
              app.log.warn(
                {
                  err: errorMessage(dbErr),
                  requestId: created.id,
                  backend: chosenBackend.id,
                },
                'Failed to record background fulfilment failure note',
              );
            }
          };

          const task = (async () => {
            try {
              const outcome = await finish(controller.signal);
              if (controller.signal.aborted || !db.open) {
                return;
              }
              if (outcome.failureNote !== undefined) {
                recordFailureNote(outcome.failureNote);
                return;
              }
              const update: { status?: 'approved'; note?: string; ref?: string | null } = {};
              if (outcome.status !== undefined) update.status = outcome.status;
              if (!hasCustomNote && outcome.note !== undefined) update.note = outcome.note;
              if (outcome.ref !== undefined) update.ref = outcome.ref;
              updateBookRequestFulfillment(db, created.id, update);
              core.upstreamCaches?.invalidateRecentRequests();
            } catch (err) {
              if (controller.signal.aborted || !db.open) {
                return;
              }
              app.log.warn(
                {
                  err: errorMessage(err),
                  requestId: created.id,
                  backend: chosenBackend.id,
                },
                'Background book fulfilment failed',
              );
              recordFailureNote(`${chosenBackend.label} request failed — review manually`);
            } finally {
              bookCancellation.releaseFulfilment(created.id);
            }
          })();
          pendingBackgroundFulfills.add(task);
          void task
            .finally(() => {
              pendingBackgroundFulfills.delete(task);
            })
            .catch(() => undefined);
        }

        core.upstreamCaches?.invalidateRecentRequests();
        return reply.code(201).send({
          request: BookRequestRecordSchema.parse(stampOne(authSession.user, created)),
        });
      } finally {
        bookPostsInFlight.delete(authSession.user.id);
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/requests/books/:id',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const id = parseRequestIdParam(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid book request ID' });
      }
      try {
        await bookCancellation.cancel(authSession.user, id);
      } catch (err) {
        if (err instanceof RequestCancelRefusal) {
          return reply.code(err.status).send({ error: err.message });
        }
        throw err;
      }
      core.upstreamCaches?.invalidateRecentRequests();
      return reply.code(200).send({ ok: true });
    },
  );

  // --- Local Book & Audiobook Issues (SQLite) ---

  app.get(
    '/api/requests/books/issues',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const issues = listMediaIssuesForUser(db, authSession.user);
      return LocalMediaIssuesResponseSchema.parse({ issues });
    },
  );

  app.post(
    '/api/requests/books/issues',
    {
      preHandler: [requireAuth, requireCsrf],
    },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const parsed = CreateLocalMediaIssueRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid issue payload' });
      }
      const created = createMediaIssue(db, authSession.user, parsed.data);
      return reply.code(201).send({
        issue: LocalMediaIssueRecordSchema.parse(created),
      });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/admin/requests/books/issues/:id',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const id = parseRequestIdParam(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid issue ID' });
      }
      const parsed = UpdateLocalMediaIssueRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid issue update payload' });
      }
      const updated = updateMediaIssueStatus(db, id, parsed.data);
      if (!updated) {
        return reply.code(404).send({ error: 'Issue not found' });
      }
      return reply.code(200).send({
        issue: LocalMediaIssueRecordSchema.parse(updated),
      });
    },
  );
}
