import type Database from 'better-sqlite3';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { AuthUser } from '@homelobby/shared';
import {
  AddIssueCommentRequestSchema,
  CreateIssueRequestSchema,
  IssueCommentSchema,
  IssueListResponseSchema,
  IssueSummarySchema,
  IssueThreadResponseSchema,
  UpdateIssueStatusRequestSchema,
} from '@homelobby/shared';
import { saveIssueTargetHint } from '../db/issueTargetHints.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { isVisible, sendFeatureDisabled, type FeatureGate } from '../services/features/visibility.js';
import {
  listIssues,
  IssueProviderError,
  mapIssueError,
  type IssueProvider,
  type IssueProviderRegistry,
} from '../services/issues/index.js';
import { requireSession, errorMessage } from './shared.js';

export interface IssuesRoutesOptions {
  readonly db: Database.Database;
  readonly issueProviders: IssueProviderRegistry;
  /** Switched-off providers are left out of lists and refuse every action with 403. */
  readonly features?: FeatureGate;
  readonly sessionSecret?: string;
}

type Action = 'create' | 'threads' | 'comment' | 'setStatus';

interface ProviderParams {
  readonly provider: string;
}

interface IssueParams extends ProviderParams {
  readonly id: string;
}

/** Resolves the provider or sends 404 (unknown/unconfigured) / 400 (capability missing). */
function resolveProvider(
  registry: IssueProviderRegistry,
  slug: string,
  action: Action,
  reply: FastifyReply,
  features: FeatureGate | undefined,
  user: AuthUser,
): IssueProvider | null {
  const provider = registry.get(slug);
  if (!provider || !provider.isConfigured()) {
    void reply.code(404).send({ error: 'Unknown issue provider' });
    return null;
  }
  if (!isVisible(features, provider.featureIds, user)) {
    void sendFeatureDisabled(reply);
    return null;
  }
  const supported =
    action === 'create'
      ? provider.capabilities.create && provider.create !== undefined
      : action === 'threads'
        ? provider.capabilities.threads && provider.thread !== undefined
        : action === 'comment'
          ? provider.capabilities.comment && provider.comment !== undefined
          : provider.capabilities.setStatus && provider.setStatus !== undefined;
  if (!supported) {
    void reply.code(400).send({ error: 'Provider does not support this action' });
    return null;
  }
  return provider;
}

export async function registerIssuesRoutes(
  app: FastifyInstance,
  opts: IssuesRoutesOptions,
): Promise<void> {
  const { requireAuth, requireCsrf } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get('/api/issues', { preHandler: [requireAuth] }, async (request, reply) => {
    const authSession = requireSession(request, reply);
    if (!authSession) return;
    const result = await listIssues(opts.issueProviders, {
      viewer: authSession.user,
      allUsers: authSession.user.role === 'admin',
      log: request.log,
      db: opts.db,
      ...(opts.features ? { features: opts.features } : {}),
    });
    return IssueListResponseSchema.parse(result);
  });

  app.post<{ Params: ProviderParams }>(
    '/api/issues/:provider',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const provider = resolveProvider(opts.issueProviders, request.params.provider, 'create', reply, opts.features, authSession.user);
      if (!provider?.create) return reply;
      const parsed = CreateIssueRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid issue payload' });
      }
      if (
        provider.targetFeatureIds &&
        !isVisible(opts.features, provider.targetFeatureIds(parsed.data.target), authSession.user)
      ) {
        return sendFeatureDisabled(reply);
      }
      if (parsed.data.message.length > provider.maxMessageLength) {
        return reply
          .code(400)
          .send({ error: `Message must be ${provider.maxMessageLength} characters or fewer` });
      }
      try {
        const created = await provider.create(authSession.user, parsed.data);
        const { target } = parsed.data;
        if (created.id !== '' && (target.parent || target.posterUrl)) {
          try {
            saveIssueTargetHint(opts.db, {
              provider: provider.id,
              issueId: created.id,
              childKind: target.kind,
              childId: target.id,
              parentKind: target.parent?.kind ?? null,
              parentId: target.parent?.id ?? null,
              posterUrl: target.posterUrl ?? null,
            });
          } catch (hintErr) {
            request.log.warn(
              { provider: provider.id, err: errorMessage(hintErr) },
              'Failed to save issue target hint',
            );
          }
        }
        return reply.code(201).send(IssueSummarySchema.parse(created));
      } catch (err) {
        request.log.warn(
          { provider: provider.id, err: errorMessage(err) },
          'Failed to submit issue',
        );
        if (err instanceof IssueProviderError) {
          return reply.code(err.code).send({ error: err.message });
        }
        return reply.code(502).send({ error: 'Unable to submit issue' });
      }
    },
  );

  app.get<{ Params: IssueParams }>(
    '/api/issues/:provider/:id/thread',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const provider = resolveProvider(opts.issueProviders, request.params.provider, 'threads', reply, opts.features, authSession.user);
      if (!provider?.thread) return reply;
      if (!provider.isValidId(request.params.id)) {
        return reply.code(400).send({ error: 'Invalid issue id' });
      }
      try {
        const thread = await provider.thread(authSession.user, request.params.id);
        return IssueThreadResponseSchema.parse(thread);
      } catch (err) {
        request.log.warn(
          { provider: provider.id, err: errorMessage(err) },
          'Failed to fetch issue thread',
        );
        const mapped = mapIssueError(err);
        return reply.code(mapped.code).send({ error: mapped.error });
      }
    },
  );

  app.post<{ Params: IssueParams }>(
    '/api/issues/:provider/:id/comments',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const provider = resolveProvider(opts.issueProviders, request.params.provider, 'comment', reply, opts.features, authSession.user);
      if (!provider?.comment) return reply;
      if (!provider.isValidId(request.params.id)) {
        return reply.code(400).send({ error: 'Invalid issue id' });
      }
      const parsed = AddIssueCommentRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid comment payload' });
      }
      try {
        const comment = await provider.comment(authSession.user, request.params.id, parsed.data.body);
        return reply.code(201).send(IssueCommentSchema.parse(comment));
      } catch (err) {
        request.log.warn(
          { provider: provider.id, err: errorMessage(err) },
          'Failed to add issue comment',
        );
        const mapped = mapIssueError(err);
        return reply.code(mapped.code).send({ error: mapped.error });
      }
    },
  );

  app.post<{ Params: IssueParams }>(
    '/api/issues/:provider/:id/status',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const provider = resolveProvider(opts.issueProviders, request.params.provider, 'setStatus', reply, opts.features, authSession.user);
      if (!provider?.setStatus) return reply;
      if (!provider.isValidId(request.params.id)) {
        return reply.code(400).send({ error: 'Invalid issue id' });
      }
      const parsed = UpdateIssueStatusRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid status payload' });
      }
      try {
        const thread = await provider.setStatus(authSession.user, request.params.id, parsed.data.status);
        return IssueThreadResponseSchema.parse(thread);
      } catch (err) {
        request.log.warn(
          { provider: provider.id, err: errorMessage(err) },
          'Failed to update issue status',
        );
        const mapped = mapIssueError(err);
        return reply.code(mapped.code).send({ error: mapped.error });
      }
    },
  );
}
