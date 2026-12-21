import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  OnboardingAdminResponseSchema,
  OnboardingCardsResponseSchema,
  OnboardingCreateSchema,
  OnboardingDeleteResponseSchema,
  OnboardingDismissResponseSchema,
  OnboardingPlacementSchema,
  OnboardingTemplateIdSchema,
  OnboardingTemplateUpdateSchema,
  type OnboardingAction,
  type OnboardingExtraLink,
} from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import {
  deleteCustomTemplate,
  listCustomTemplates,
  saveCustomTemplate,
  saveOverride,
  updateCustomPlacements,
  validateOnboardingTitle,
  validateSafeOnboardingBody,
  validateSafeUrl,
  type OnboardingRegistry,
  type OnboardingService,
  type ValidationResult,
} from '../services/onboarding/index.js';

// eslint-disable-next-line no-control-regex -- rejects control characters in action labels
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function validateActionLabel(label: string): ValidationResult {
  const trimmed = label.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Action label must not be empty' };
  }
  if (trimmed.length > 60) {
    return { ok: false, error: 'Action label must be at most 60 characters' };
  }
  if (/[<>]/.test(trimmed) || CONTROL_CHARS.test(trimmed)) {
    return { ok: false, error: 'Action label must be plain text' };
  }
  return { ok: true };
}

function validateEditableAction(action: OnboardingAction): ValidationResult {
  if (action.type !== 'link' && action.type !== 'route') {
    return { ok: false, error: 'Only link and route actions are editable' };
  }
  const target = action.type === 'link' ? action.url : action.route;
  return validateSafeUrl(target);
}

function validateExtraLinks(links: readonly OnboardingExtraLink[]): ValidationResult {
  for (const link of links) {
    const labelResult = validateActionLabel(link.label);
    if (!labelResult.ok) {
      return labelResult;
    }
    const urlResult = validateSafeUrl(link.url);
    if (!urlResult.ok) {
      return urlResult;
    }
  }
  return { ok: true };
}

export interface OnboardingRoutesOptions {
  readonly db: Database.Database;
  readonly registry: OnboardingRegistry;
  readonly onboarding: OnboardingService;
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

  app.post(
    '/api/admin/onboarding',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const parsed = OnboardingCreateSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid onboarding card',
          fields: parsed.error.flatten().fieldErrors,
        });
      }
      const data = parsed.data;
      if (
        opts.registry.get(data.id) ||
        listCustomTemplates(opts.db).some((t) => t.id === data.id)
      ) {
        return reply.code(400).send({
          error: 'An onboarding card with this id already exists',
          fields: { id: ['An onboarding card with this id already exists'] },
        });
      }
      const titleResult = validateOnboardingTitle(data.title);
      if (!titleResult.ok) {
        return reply.code(400).send({
          error: titleResult.error,
          fields: { title: [titleResult.error] },
        });
      }
      const bodyResult = validateSafeOnboardingBody(data.body);
      if (!bodyResult.ok) {
        return reply.code(400).send({
          error: bodyResult.error,
          fields: { body: [bodyResult.error] },
        });
      }
      const actionLabelResult = validateActionLabel(data.actionLabel);
      if (!actionLabelResult.ok) {
        return reply.code(400).send({
          error: actionLabelResult.error,
          fields: { actionLabel: [actionLabelResult.error] },
        });
      }
      const actionResult = validateEditableAction(data.action);
      if (!actionResult.ok) {
        return reply.code(400).send({
          error: actionResult.error,
          fields: { action: [actionResult.error] },
        });
      }
      if (data.extraLinks) {
        const extraLinksResult = validateExtraLinks(data.extraLinks);
        if (!extraLinksResult.ok) {
          return reply.code(400).send({
            error: extraLinksResult.error,
            fields: { extraLinks: [extraLinksResult.error] },
          });
        }
      }
      saveCustomTemplate(opts.db, data);
      return OnboardingAdminResponseSchema.parse(await opts.onboarding.adminList(authSession.user));
    },
  );

  app.put<{ Params: { templateId: string } }>(
    '/api/admin/onboarding/:templateId',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const templateId = request.params.templateId;
      const template =
        opts.registry.get(templateId) ??
        listCustomTemplates(opts.db).find((t) => t.id === templateId);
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
      const { title, body, enabled, actionLabel, action, extraLinks, placements } = parsed.data;
      if (typeof title === 'string') {
        const result = validateOnboardingTitle(title);
        if (!result.ok) {
          return reply.code(400).send({ error: result.error, fields: { title: [result.error] } });
        }
      }
      if (typeof body === 'string') {
        const result = validateSafeOnboardingBody(body);
        if (!result.ok) {
          return reply.code(400).send({ error: result.error, fields: { body: [result.error] } });
        }
      }
      if (typeof actionLabel === 'string') {
        const result = validateActionLabel(actionLabel);
        if (!result.ok) {
          return reply
            .code(400)
            .send({ error: result.error, fields: { actionLabel: [result.error] } });
        }
      }
      if (action !== undefined && action !== null) {
        const result = validateEditableAction(action);
        if (!result.ok) {
          return reply.code(400).send({ error: result.error, fields: { action: [result.error] } });
        }
      }
      if (extraLinks !== undefined && extraLinks !== null) {
        const result = validateExtraLinks(extraLinks);
        if (!result.ok) {
          return reply
            .code(400)
            .send({ error: result.error, fields: { extraLinks: [result.error] } });
        }
      }
      if (placements !== undefined) {
        if (opts.registry.get(templateId)) {
          return reply.code(400).send({
            error: 'Placements are fixed on built-in cards.',
            fields: { placements: ['Placements are fixed on built-in cards.'] },
          });
        }
        if (!updateCustomPlacements(opts.db, templateId, placements)) {
          return reply.code(404).send({ error: 'Onboarding template not found' });
        }
      }
      saveOverride(opts.db, template.id, {
        ...(enabled !== undefined ? { enabled } : {}),
        ...(title !== undefined ? { title } : {}),
        ...(body !== undefined ? { body } : {}),
        ...(actionLabel !== undefined ? { actionLabel } : {}),
        ...(action !== undefined ? { action } : {}),
        ...(extraLinks !== undefined ? { extraLinks } : {}),
      });
      return OnboardingAdminResponseSchema.parse(await opts.onboarding.adminList(authSession.user));
    },
  );

  app.delete<{ Params: { templateId: string } }>(
    '/api/admin/onboarding/:templateId',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const authSession = request.authSession;
      if (!authSession) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      const id = request.params.templateId;
      if (opts.registry.get(id)) {
        return reply
          .code(400)
          .send({ error: 'Built-in cards cannot be deleted; disable them instead.' });
      }
      if (!deleteCustomTemplate(opts.db, id)) {
        return reply.code(404).send({ error: 'Onboarding template not found' });
      }
      return OnboardingDeleteResponseSchema.parse({ ok: true });
    },
  );
}
