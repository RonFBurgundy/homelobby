import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  ONBOARDING_PLACEMENTS,
  ONBOARDING_PLACEMENTS_MAX,
  OnboardingAdminResponseSchema,
  OnboardingBulkUpdateSchema,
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
  listOverrides,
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
import { requireSession } from './shared.js';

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

function computeBulkPlacements(
  current: readonly string[],
  add: readonly string[],
  remove: readonly string[],
): string[] {
  const nextSet = new Set(current);
  for (const p of add) {
    nextSet.add(p);
  }
  for (const p of remove) {
    nextSet.delete(p);
  }
  const canonicalOrder = new Map<string, number>(ONBOARDING_PLACEMENTS.map((p, i) => [p, i]));
  return [...nextSet].sort((a, b) => {
    const ia = canonicalOrder.get(a);
    const ib = canonicalOrder.get(b);
    if (ia !== undefined && ib !== undefined) return ia - ib;
    if (ia !== undefined) return -1;
    if (ib !== undefined) return 1;
    return 0;
  });
}

function samePlacementSet(a: readonly string[], b: readonly string[]): boolean {
  const bSet = new Set(b);
  return a.length === bSet.size && a.every((p) => bSet.has(p));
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
      const authSession = requireSession(request, reply);
      if (!authSession) return;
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
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const id = OnboardingTemplateIdSchema.safeParse(request.params.id);
      if (!id.success || !(await opts.onboarding.dismiss(authSession.user, id.data))) {
        return reply.code(404).send({ error: 'Onboarding card not found' });
      }
      return OnboardingDismissResponseSchema.parse({ ok: true });
    },
  );

  app.get('/api/admin/onboarding', { preHandler: [requireAuth, requireAdmin] }, async (request, reply) => {
    const authSession = requireSession(request, reply);
    if (!authSession) return;
    return OnboardingAdminResponseSchema.parse(await opts.onboarding.adminList(authSession.user));
  });

  app.post(
    '/api/admin/onboarding',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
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
        listCustomTemplates(opts.db, request.log).some((t) => t.id === data.id)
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
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const templateId = request.params.templateId;
      const template =
        opts.registry.get(templateId) ??
        listCustomTemplates(opts.db, request.log).find((t) => t.id === templateId);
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
      const isBuiltIn = opts.registry.get(templateId) !== undefined;
      if (placements !== undefined && !isBuiltIn) {
        if (placements === null) {
          return reply.code(400).send({
            error: 'Custom cards have no default placements.',
            fields: { placements: ['Custom cards have no default placements.'] },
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
        ...(isBuiltIn && placements !== undefined ? { placements } : {}),
      });
      return OnboardingAdminResponseSchema.parse(await opts.onboarding.adminList(authSession.user));
    },
  );

  app.post(
    '/api/admin/onboarding/bulk',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
      const parsed = OnboardingBulkUpdateSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid bulk onboarding update',
          fields: parsed.error.flatten().fieldErrors,
        });
      }
      const { templateIds, enabled, addPlacements, removePlacements } = parsed.data;
      const uniqueIds = [...new Set(templateIds)];
      const customById = new Map(
        listCustomTemplates(opts.db, request.log).map((t) => [t.id, t] as const),
      );
      const missingIds: string[] = [];
      const targets: Array<{
        readonly id: string;
        readonly isBuiltIn: boolean;
        readonly defaultPlacements: readonly string[];
      }> = [];
      for (const id of uniqueIds) {
        const builtIn = opts.registry.get(id);
        if (builtIn) {
          targets.push({ id, isBuiltIn: true, defaultPlacements: builtIn.placements });
          continue;
        }
        const custom = customById.get(id);
        if (custom) {
          targets.push({ id, isBuiltIn: false, defaultPlacements: custom.placements });
          continue;
        }
        missingIds.push(id);
      }
      if (missingIds.length > 0) {
        return reply.code(404).send({
          error: `Onboarding template(s) not found: ${missingIds.join(', ')}`,
          missingIds,
        });
      }

      const touchPlacements =
        (addPlacements !== undefined && addPlacements.length > 0) ||
        (removePlacements !== undefined && removePlacements.length > 0);
      const overrides = touchPlacements ? listOverrides(opts.db, request.log) : undefined;
      const invalidIds: string[] = [];
      const plans: Array<{
        readonly id: string;
        readonly isBuiltIn: boolean;
        readonly placementsUpdate?: readonly string[] | null;
      }> = [];

      for (const target of targets) {
        if (!touchPlacements) {
          plans.push({ id: target.id, isBuiltIn: target.isBuiltIn });
          continue;
        }
        const current = target.isBuiltIn
          ? (overrides?.get(target.id)?.placements ?? target.defaultPlacements)
          : target.defaultPlacements;
        const next = computeBulkPlacements(
          current,
          addPlacements ?? [],
          removePlacements ?? [],
        );
        if (next.length === 0 || next.length > ONBOARDING_PLACEMENTS_MAX) {
          invalidIds.push(target.id);
          continue;
        }
        const placementsUpdate =
          target.isBuiltIn && samePlacementSet(next, target.defaultPlacements) ? null : next;
        plans.push({ id: target.id, isBuiltIn: target.isBuiltIn, placementsUpdate });
      }

      if (invalidIds.length > 0) {
        return reply.code(400).send({
          error: `Bulk placement update leaves invalid placements (must be 1–${ONBOARDING_PLACEMENTS_MAX}) for: ${invalidIds.join(', ')}`,
          templateIds: invalidIds,
        });
      }

      const applyBulk = opts.db.transaction(() => {
        for (const plan of plans) {
          if (plan.isBuiltIn) {
            saveOverride(
              opts.db,
              plan.id,
              {
                ...(enabled !== undefined ? { enabled } : {}),
                ...(plan.placementsUpdate !== undefined
                  ? { placements: plan.placementsUpdate }
                  : {}),
              },
              request.log,
            );
          } else {
            if (enabled !== undefined) {
              saveOverride(opts.db, plan.id, { enabled }, request.log);
            }
            if (plan.placementsUpdate !== undefined && plan.placementsUpdate !== null) {
              updateCustomPlacements(opts.db, plan.id, plan.placementsUpdate);
            }
          }
        }
      });
      applyBulk();

      request.log.info(
        {
          count: plans.length,
          enabled,
          addPlacements,
          removePlacements,
          adminUserId: authSession.user.id,
        },
        'Onboarding cards bulk edit',
      );
      return OnboardingAdminResponseSchema.parse(await opts.onboarding.adminList(authSession.user));
    },
  );

  app.delete<{ Params: { templateId: string } }>(
    '/api/admin/onboarding/:templateId',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const authSession = requireSession(request, reply);
      if (!authSession) return;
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
