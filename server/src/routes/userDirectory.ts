import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { AdminUserDirectoryResponseSchema } from '@homelobby/shared';
import { mapSubjectRoles } from '../db/index.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import type { UserDirectoryRegistry } from '../services/userDirectory/index.js';

export interface UserDirectoryRoutesOptions {
  readonly db: Database.Database;
  readonly userDirectory: UserDirectoryRegistry;
  readonly sessionSecret?: string;
}

export async function registerUserDirectoryRoutes(
  app: FastifyInstance,
  opts: UserDirectoryRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get('/api/admin/users/directory', { preHandler: [requireAuth, requireAdmin] }, async () => {
    const directoryUsers = await opts.userDirectory.listUsers();
    // Subject-keyed so Jellyfin and OIDC users (not just Plex ids) show as signed in.
    const rolesBySubject = mapSubjectRoles(opts.db);

    return AdminUserDirectoryResponseSchema.parse({
      users: directoryUsers.map((entry) => {
        const role = rolesBySubject.get(`${entry.source}:${entry.externalId}`);
        return {
          externalId: entry.externalId,
          username: entry.username,
          email: entry.email,
          thumb: entry.thumb,
          source: entry.source,
          signedIn: role !== undefined,
          role: role ?? null,
        };
      }),
    });
  });
}
