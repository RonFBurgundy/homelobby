import type { FastifyInstance } from 'fastify';
import {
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
  type BookRequestRecord,
} from '@homelobby/shared';
import {
  createBookRequest,
  deleteBookRequest,
  getBookRequestById,
  listBookRequestsForUser,
  listBookRequestsForUserPage,
  updateBookRequestFulfillment,
} from '../../db/bookRequests.js';
import {
  createMediaIssue,
  listMediaIssuesForUser,
  updateMediaIssueStatus,
} from '../../db/mediaIssues.js';
import {
  attachDownloads,
} from '../../services/bookDownloadProgress.js';
import {
  BOOKS_INTEGRATION,
  recordLocalRequest,
} from '../../services/quotas/index.js';
import { parseDigits, parseRequestIdParam } from '../../routes/shared.js';
import type { BookDiscoverProvider, BookMetadataProvider } from '../../providers/index.js';
import type { BookFulfilmentSubmitResult } from '../../services/bookFulfilment/types.js';
import type { RouteDeps } from '../types.js';
import { sendFeatureDisabled } from '../../services/features/visibility.js';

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
  const { db, bookReconciler } = core;
  const { bookMetadata, bookDiscover } = deps.books;
  const { requireAuth, requireAdmin, requireCsrf } = guards;

  const pendingAutoFulfills = new Set<Promise<void>>();
  const autoFulfillControllers = new Map<number, AbortController>();

  app.addHook('onClose', async () => {
    for (const controller of autoFulfillControllers.values()) {
      controller.abort();
    }
    autoFulfillControllers.clear();
    if (pendingAutoFulfills.size > 0) {
      await Promise.allSettled([...pendingAutoFulfills]);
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
          { err: err instanceof Error ? err.message : 'Unknown error' },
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
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to search book metadata',
        );
        return reply.code(502).send({ error: 'Unable to search books right now' });
      }
    },
  );

  app.get<{ Querystring: { path?: string } }>(
    '/api/requests/books/cover',
    {
      preHandler: [requireAuth],
      config: {
        rateLimit: false,
      },
    },
    async (request, reply) => {
      const coverPath = typeof request.query.path === 'string' ? request.query.path : '';
      try {
        const cover = await bookMetadata.fetchCover(coverPath);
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

  app.get<{ Querystring: { limit?: string; offset?: string } }>(
    '/api/requests/books',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const rawLimit = request.query.limit;
      const rawOffset = request.query.offset;
      const paged = rawLimit !== undefined || rawOffset !== undefined;
      let rawRequests: BookRequestRecord[];
      let hasMore = false;
      if (paged) {
        const limit = Math.min(Math.max(parseDigits(rawLimit) ?? 20, 1), 100);
        const offset = parseDigits(rawOffset) ?? 0;
        const pageResult = listBookRequestsForUserPage(db, authSession.user, limit, offset);
        rawRequests = pageResult.requests;
        hasMore = pageResult.hasMore;
      } else {
        rawRequests = listBookRequestsForUser(db, authSession.user);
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
            { err: err instanceof Error ? err.message : 'Unknown error' },
            'Failed to load Shelfmark queue for book download progress',
          );
        }
      }
      return BookRequestsListResponseSchema.parse({
        requests,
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
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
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
        const rawExternalId = parsed.data.externalId?.trim() ?? '';
        const strippedExternalId = rawExternalId.startsWith('shelfmark:')
          ? rawExternalId.slice('shelfmark:'.length).trim()
          : rawExternalId;
        const effectiveProvider =
          parsed.data.provider ?? (rawExternalId.startsWith('ol:') ? 'metadata' : 'hardcover');
        // A registered fulfilment backend (AudioBookRequest, ...) takes the request ahead of the
        // built-in Shelfmark path; with none configured for this kind, Shelfmark handles it.
        const backend = core.bookFulfilment.select(parsed.data.kind);
        const useAsyncAutoFulfill =
          backend === undefined &&
          bookMetadata.autoFulfillEnabled === true &&
          bookMetadata.shelfmarkUrl !== null &&
          strippedExternalId.length > 0 &&
          effectiveProvider !== 'metadata';
        const hasCustomNote = parsed.data.note.trim().length > 0;

        if (useAsyncAutoFulfill) {
          const initialNote = hasCustomNote ? parsed.data.note : 'Searching Shelfmark...';
          const { record: created, isNew } = db.transaction(() => {
            const maxIdBefore =
              db.prepare<[], { m: number | null }>('SELECT MAX(id) AS m FROM book_requests').get()
                ?.m ?? 0;
            const record = createBookRequest(db, authSession.user, {
              ...parsed.data,
              note: initialNote,
            });
            const inserted = record.id > maxIdBefore;
            if (inserted) {
              recordLocalRequest(db, {
                integration: BOOKS_INTEGRATION,
                kind: parsed.data.kind,
                userId: authSession.user.id,
              });
            }
            return { record, isNew: inserted };
          })();

          if (isNew) {
            const controller = new AbortController();
            autoFulfillControllers.set(created.id, controller);
            const task = (async () => {
              try {
                const result = await bookMetadata.submitShelfmarkRequest(
                  authSession.user,
                  parsed.data,
                  { signal: controller.signal },
                );
                if (controller.signal.aborted || !db.open) {
                  return;
                }
                if (result.autoFulfilled === true) {
                  updateBookRequestFulfillment(db, created.id, {
                    status: 'approved',
                    ...(hasCustomNote ? {} : { note: 'Auto-queued in Shelfmark' }),
                  });
                } else if (result.forwarded && result.shelfmarkRequestId !== null) {
                  if (!hasCustomNote) {
                    updateBookRequestFulfillment(db, created.id, {
                      note: `Sent to Shelfmark (#${result.shelfmarkRequestId})`,
                    });
                  }
                } else if (result.forwarded) {
                  if (!hasCustomNote) {
                    updateBookRequestFulfillment(db, created.id, {
                      note: 'Sent to Shelfmark',
                    });
                  }
                } else if (!hasCustomNote) {
                  updateBookRequestFulfillment(db, created.id, { note: '' });
                }
              } catch (err) {
                if (controller.signal.aborted || !db.open) {
                  return;
                }
                app.log.warn(
                  {
                    err: err instanceof Error ? err.message : 'Unknown error',
                    requestId: created.id,
                  },
                  'Background Shelfmark fulfillment failed',
                );
                try {
                  if (db.open) {
                    const failureSuffix = 'Shelfmark request failed — review manually';
                    updateBookRequestFulfillment(db, created.id, {
                      note: hasCustomNote
                        ? `${parsed.data.note.trim()} [${failureSuffix}]`
                        : failureSuffix,
                    });
                  }
                } catch (dbErr) {
                  app.log.warn(
                    {
                      err: dbErr instanceof Error ? dbErr.message : 'Unknown error',
                      requestId: created.id,
                    },
                    'Failed to record background Shelfmark failure note',
                  );
                }
              } finally {
                autoFulfillControllers.delete(created.id);
              }
            })();
            pendingAutoFulfills.add(task);
            void task
              .finally(() => {
                pendingAutoFulfills.delete(task);
              })
              .catch(() => undefined);
          }

          return reply.code(201).send({
            request: BookRequestRecordSchema.parse(created),
          });
        }

        if (backend) {
          let submitted: BookFulfilmentSubmitResult;
          try {
            submitted = await backend.submit(authSession.user, parsed.data, { log: request.log });
          } catch (err) {
            request.log.warn(
              { backend: backend.id, err: err instanceof Error ? err.message : 'Unknown error' },
              'Failed to submit book request to fulfilment backend',
            );
            return reply.code(502).send({ error: `Unable to submit book request to ${backend.label}` });
          }
          const backendRecheck = quotas?.check(authSession.user, 'books', parsed.data.kind);
          if (backendRecheck && !backendRecheck.ok) {
            return reply.code(429).send({ error: backendRecheck.message });
          }
          const created = db.transaction(() => {
            const maxIdBefore =
              db.prepare<[], { m: number | null }>('SELECT MAX(id) AS m FROM book_requests').get()
                ?.m ?? 0;
            const record = createBookRequest(
              db,
              authSession.user,
              { ...parsed.data, note: hasCustomNote ? parsed.data.note : submitted.note },
              { fulfilment: { backend: backend.id, ref: submitted.ref } },
            );
            if (record.id > maxIdBefore) {
              recordLocalRequest(db, {
                integration: BOOKS_INTEGRATION,
                kind: parsed.data.kind,
                userId: authSession.user.id,
              });
            }
            return record;
          })();
          return reply.code(201).send({ request: BookRequestRecordSchema.parse(created) });
        }

        let forwarded = false;
        let autoFulfilled = false;
        let shelfmarkRequestId: number | null = null;
        try {
          const result = await bookMetadata.submitShelfmarkRequest(
            authSession.user,
            parsed.data,
          );
          forwarded = result.forwarded;
          autoFulfilled = result.autoFulfilled === true;
          shelfmarkRequestId = result.shelfmarkRequestId;
        } catch (err) {
          request.log.warn(
            { err: err instanceof Error ? err.message : 'Unknown error' },
            'Failed to submit book request to Shelfmark',
          );
          return reply.code(502).send({ error: 'Unable to submit book request to Shelfmark' });
        }
        // Re-check synchronously right before the insert: the ledger may have
        // moved while the Shelfmark call was in flight.
        const recheck = quotas?.check(authSession.user, 'books', parsed.data.kind);
        if (recheck && !recheck.ok) {
          return reply.code(429).send({ error: recheck.message });
        }
        const note =
          hasCustomNote
            ? parsed.data.note
            : autoFulfilled
              ? 'Auto-queued in Shelfmark'
              : forwarded && shelfmarkRequestId !== null
                ? `Sent to Shelfmark (#${shelfmarkRequestId})`
                : parsed.data.note;
        const created = db.transaction(() => {
          const maxIdBefore =
            db.prepare<[], { m: number | null }>('SELECT MAX(id) AS m FROM book_requests').get()
              ?.m ?? 0;
          const record = createBookRequest(
            db,
            authSession.user,
            {
              ...parsed.data,
              note,
            },
            autoFulfilled ? { status: 'approved' } : undefined,
          );
          // createBookRequest returns an existing open request for a duplicate
          // title; only a genuinely new row counts against the quota.
          if (record.id > maxIdBefore) {
            recordLocalRequest(db, {
              integration: BOOKS_INTEGRATION,
              kind: parsed.data.kind,
              userId: authSession.user.id,
            });
          }
          return record;
        })();
        return reply.code(201).send({
          request: BookRequestRecordSchema.parse(created),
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
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const id = parseRequestIdParam(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid book request ID' });
      }
      const existing = getBookRequestById(db, id);
      if (!existing) {
        return reply.code(404).send({ error: 'Book request not found' });
      }
      const isOwnPending = existing.userId === authSession.user.id && existing.status === 'pending';
      if (!isOwnPending) {
        return reply.code(403).send({ error: 'Not allowed to remove this request' });
      }
      autoFulfillControllers.get(id)?.abort();
      deleteBookRequest(db, id);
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
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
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
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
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
