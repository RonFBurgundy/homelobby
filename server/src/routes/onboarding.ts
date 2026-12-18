import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  OnboardingAdminResponseSchema,
  OnboardingCardsResponseSchema,
  OnboardingDismissResponseSchema,
  OnboardingPlacementSchema,
  OnboardingTemplateIdSchema,
  OnboardingTemplateUpdateSchema,
} from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import {
  saveOverride,
  validateOnboardingBody,
  validateOnboardingTitle,
  type OnboardingRegistry,
  type OnboardingService,
} from '../services/onboarding/index.js';

export interface OnboardingRoutesOptions {
  readonly db: Database.Database;
  readonly registry: OnboardingRegistry;
  readonly onboarding: OnboardingService;
  readonly linkHosts: readonly string[];
  readonly sessionSecret?: string;
}

export async function registerOnboardingRoutes(
  app: FastifyInstance,
  opts: OnboardingRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );

  app.get<{ Querystring: { placement?: string } }>(
    '/api/onboarding/cards',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const placement = OnboardingPlacementSchema.safeParse(request.query.placement);
      if (!placement.success) {
        return reply.code(400).send({ error: 'A valid placement query parameter is required' });
      }
      return OnboardingCardsResponseSchema.parse({
        cards: await opts.onboarding.cardsFor(authSession.user, placement.data),
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/onboarding/cards/:id/dismiss',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const id = OnboardingTemplateIdSchema.safeParse(request.params.id);
      if (!id.success || !(await opts.onboarding.dismiss(authSession.user, id.data))) {
        return reply.code(404).send({ error: 'Onboarding card not found' });
      }
      return OnboardingDismissResponseSchema.parse({ ok: true });
    },
  );

  app.get('/api/admin/onboarding', { preHandler: [requireAuth, requireAdmin] }, async (request, reply) => {
    const authSession = request.authSession;
    if (!authSession) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    return OnboardingAdminResponseSchema.parse(await opts.onboarding.adminList(authSession.user));
  });

  app.put<{ Params: { templateId: string } }>(
    '/api/admin/onboarding/:templateId',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const template = opts.registry.get(request.params.templateId);
      if (!template) {
        return reply.code(404).send({ error: 'Onboarding template not found' });
      }
      const parsed = OnboardingTemplateUpdateSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid onboarding update',
          fields: parsed.error.flatten().fieldErrors,
        });
      }
      const { title, body, enabled } = parsed.data;
      if (typeof title === 'string') {
        const result = validateOnboardingTitle(title);
        if (!result.ok) {
          return reply.code(400).send({ error: result.error, fields: { title: [result.error] } });
        }
      }
      if (typeof body === 'string') {
        const result = validateOnboardingBody(body, opts.linkHosts);
        if (!result.ok) {
          return reply.code(400).send({ error: result.error, fields: { body: [result.error] } });
        }
      }
      saveOverride(opts.db, template.id, {
        ...(enabled !== undefined ? { enabled } : {}),
        ...(title !== undefined ? { title } : {}),
        ...(body !== undefined ? { body } : {}),
      });
      return OnboardingAdminResponseSchema.parse(await opts.onboarding.adminList(authSession.user));
    },
  );
}
