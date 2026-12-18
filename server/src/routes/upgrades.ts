import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  CreateDonationLinkRequestSchema,
  CreateUpgradeGoalRequestSchema,
  DonationLinkSchema,
  UpdateDonationLinkRequestSchema,
  UpdateUpgradeGoalRequestSchema,
  UpgradeGoalSchema,
  UpgradesOverviewResponseSchema,
} from '@homelobby/shared';
import {
  createDonationLink,
  createUpgradeGoal,
  deleteDonationLink,
  deleteUpgradeGoal,
  listDonationLinks,
  listUpgradeGoals,
  updateDonationLink,
  updateUpgradeGoal,
} from '../db/upgrades.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { validateServiceUrl } from '../security/ssrf.js';

export interface UpgradesRoutesOptions {
  readonly db: Database.Database;
  readonly sessionSecret?: string;
}

function parseIdParam(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return null;
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return null;
  }
  return id;
}

export async function registerUpgradesRoutes(
  app: FastifyInstance,
  opts: UpgradesRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );

  app.get(
    '/api/upgrades',
    {
      preHandler: [requireAuth],
    },
    async () => {
      return UpgradesOverviewResponseSchema.parse({
        goals: listUpgradeGoals(opts.db),
        donationLinks: listDonationLinks(opts.db, { includeDisabled: false }),
      });
    },
  );

  app.get(
    '/api/admin/upgrades',
    {
      preHandler: [requireAuth, requireAdmin],
    },
    async () => {
      return UpgradesOverviewResponseSchema.parse({
        goals: listUpgradeGoals(opts.db),
        donationLinks: listDonationLinks(opts.db, { includeDisabled: true }),
      });
    },
  );

  app.post(
    '/api/admin/upgrades/goals',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const parsed = CreateUpgradeGoalRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid upgrade goal payload' });
      }

      const created = createUpgradeGoal(opts.db, parsed.data);
      return reply.code(201).send({
        goal: UpgradeGoalSchema.parse(created),
      });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/admin/upgrades/goals/:id',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const id = parseIdParam(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid upgrade goal ID' });
      }

      const parsed = UpdateUpgradeGoalRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid upgrade goal update payload' });
      }

      const updated = updateUpgradeGoal(opts.db, id, parsed.data);
      if (!updated) {
        return reply.code(404).send({ error: 'Upgrade goal not found' });
      }

      return reply.code(200).send({
        goal: UpgradeGoalSchema.parse(updated),
      });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/admin/upgrades/goals/:id',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const id = parseIdParam(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid upgrade goal ID' });
      }

      const deleted = deleteUpgradeGoal(opts.db, id);
      if (!deleted) {
        return reply.code(404).send({ error: 'Upgrade goal not found' });
      }

      return reply.code(200).send({ ok: true });
    },
  );

  app.post(
    '/api/admin/upgrades/donations',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const parsed = CreateDonationLinkRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid donation link payload' });
      }

      const urlCheck = validateServiceUrl(parsed.data.url);
      if (!urlCheck.ok) {
        return reply.code(400).send({ error: urlCheck.reason ?? 'Invalid donation URL' });
      }

      const created = createDonationLink(opts.db, parsed.data);
      return reply.code(201).send({
        donationLink: DonationLinkSchema.parse(created),
      });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/admin/upgrades/donations/:id',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const id = parseIdParam(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid donation link ID' });
      }

      const parsed = UpdateDonationLinkRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid donation link update payload' });
      }

      if (parsed.data.url !== undefined) {
        const urlCheck = validateServiceUrl(parsed.data.url);
        if (!urlCheck.ok) {
          return reply.code(400).send({ error: urlCheck.reason ?? 'Invalid donation URL' });
        }
      }

      const updated = updateDonationLink(opts.db, id, parsed.data);
      if (!updated) {
        return reply.code(404).send({ error: 'Donation link not found' });
      }

      return reply.code(200).send({
        donationLink: DonationLinkSchema.parse(updated),
      });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/admin/upgrades/donations/:id',
    {
      preHandler: [requireAuth, requireAdmin, requireCsrf],
    },
    async (request, reply) => {
      const id = parseIdParam(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid donation link ID' });
      }

      const deleted = deleteDonationLink(opts.db, id);
      if (!deleted) {
        return reply.code(404).send({ error: 'Donation link not found' });
      }

      return reply.code(200).send({ ok: true });
    },
  );
}
