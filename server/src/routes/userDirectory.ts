import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { AdminUserDirectoryResponseSchema } from '@homelobby/shared';
import { listUsers } from '../db/index.js';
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
    const dbUsers = listUsers(opts.db);
    const dbUsersByExternalId = new Map(
      dbUsers.flatMap((user) => (user.plexUserId === null ? [] : [[user.plexUserId, user] as const])),
    );

    return AdminUserDirectoryResponseSchema.parse({
      users: directoryUsers.map((entry) => {
        const dbUser = dbUsersByExternalId.get(entry.externalId);
        return {
          externalId: entry.externalId,
          username: entry.username,
          email: entry.email,
          thumb: entry.thumb,
          source: entry.source,
          signedIn: dbUser !== undefined,
          role: dbUser?.role ?? null,
        };
      }),
    });
  });
}
