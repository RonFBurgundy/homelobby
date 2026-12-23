import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { AnnouncementInputSchema, BannersResponseSchema } from '@homelobby/shared';
import {
  createAnnouncement,
  deleteAnnouncement,
  dismissAnnouncement,
  getAnnouncement,
  listAnnouncements,
  updateAnnouncement,
} from '../db/announcements.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { parseAnnouncementBannerId, type BannerRegistry } from '../services/banners/index.js';

export interface BannerRoutesOptions {
  readonly db: Database.Database;
  readonly banners: BannerRegistry;
  readonly sessionSecret?: string;
}

function parseId(raw: string): number | null {
  if (!/^\d{1,12}$/.test(raw)) return null;
  return Number(raw);
}

export async function registerBannerRoutes(app: FastifyInstance, opts: BannerRoutesOptions): Promise<void> {
  const { db, banners } = opts;
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(db, opts.sessionSecret);

  app.get('/api/banners', { preHandler: [requireAuth] }, async (request) => {
    const user = request.authSession?.user;
    if (!user) return BannersResponseSchema.parse({ banners: [] });
    return BannersResponseSchema.parse({ banners: await banners.listActive(user) });
  });

  app.post<{ Params: { id: string } }>(
    '/api/banners/:id/dismiss',
    { preHandler: [requireAuth, requireCsrf] },
    async (request, reply) => {
      const user = request.authSession?.user;
      const announcementId = parseAnnouncementBannerId(request.params.id);
      if (!user || announcementId === null) {
        return reply.code(404).send({ error: 'Banner not found' });
      }
      const announcement = getAnnouncement(db, announcementId);
      if (!announcement) return reply.code(404).send({ error: 'Banner not found' });
      if (!announcement.dismissible) {
        return reply.code(409).send({ error: 'This banner cannot be dismissed' });
      }
      dismissAnnouncement(db, user.id, announcementId);
      return reply.code(204).send();
    },
  );

  app.get('/api/admin/announcements', { preHandler: [requireAuth, requireAdmin] }, async () => ({
    announcements: listAnnouncements(db),
  }));

  app.post(
    '/api/admin/announcements',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = AnnouncementInputSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Invalid announcement' });
      const created = createAnnouncement(db, parsed.data, request.authSession?.user.id ?? null);
      request.log.info({ announcementId: created.id, adminUserId: request.authSession?.user.id }, 'Announcement created');
      return reply.code(201).send(created);
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/admin/announcements/:id',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const id = parseId(request.params.id);
      if (id === null) return reply.code(404).send({ error: 'Announcement not found' });
      const parsed = AnnouncementInputSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Invalid announcement' });
      const updated = updateAnnouncement(db, id, parsed.data);
      if (!updated) return reply.code(404).send({ error: 'Announcement not found' });
      request.log.info({ announcementId: id, adminUserId: request.authSession?.user.id }, 'Announcement updated');
      return updated;
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/admin/announcements/:id',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const id = parseId(request.params.id);
      if (id === null || !deleteAnnouncement(db, id)) {
        return reply.code(404).send({ error: 'Announcement not found' });
      }
      request.log.info({ announcementId: id, adminUserId: request.authSession?.user.id }, 'Announcement deleted');
      return reply.code(204).send();
    },
  );
}
