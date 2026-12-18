import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  findThemeContrastFailures,
  ThemeColorsSchema,
  ThemeSchema,
  type Theme,
  type ThemeColors,
} from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import { ipOnlyRateLimit } from '../security/rateLimit.js';

interface ThemeRow {
  readonly colors_json: string;
  readonly updated_at: string;
}

/** The stored overrides; an unreadable row is logged by the caller and treated as the default theme. */
export function readTheme(db: Database.Database, onCorrupt: (err: Error) => void): Theme {
  const row = db
    .prepare<[], ThemeRow>('SELECT colors_json, updated_at FROM app_theme WHERE id = 1')
    .get();
  if (!row) {
    return { colors: {}, updatedAt: null };
  }
  try {
    const colors = ThemeColorsSchema.parse(JSON.parse(row.colors_json));
    return { colors, updatedAt: row.updated_at };
  } catch (err) {
    onCorrupt(err instanceof Error ? err : new Error('Unknown theme parse error'));
    return { colors: {}, updatedAt: null };
  }
}

export function writeTheme(db: Database.Database, colors: ThemeColors): void {
  db.prepare<[string, string]>(
    `INSERT INTO app_theme (id, colors_json, updated_at) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET colors_json = excluded.colors_json, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(colors), new Date().toISOString());
}

export function resetTheme(db: Database.Database): void {
  db.prepare('DELETE FROM app_theme WHERE id = 1').run();
}

export interface ThemeRoutesOptions {
  readonly db: Database.Database;
  readonly sessionSecret?: string;
}

export async function registerThemeRoutes(
  app: FastifyInstance,
  opts: ThemeRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );
  const load = (): Theme =>
    readTheme(opts.db, (err) => {
      app.log.error({ err: err.message }, 'Stored theme is invalid; serving the default theme');
    });

  // Public: the sign-in page needs the theme before any session exists.
  app.get(
    '/api/theme',
    { config: { rateLimit: ipOnlyRateLimit(120, '1 minute') } },
    async (_request, reply) => {
      reply.header('Cache-Control', 'public, max-age=60');
      return ThemeSchema.parse(load());
    },
  );

  app.put(
    '/api/admin/theme',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const body: unknown = request.body;
      const wrapped = typeof body === 'object' && body !== null && 'colors' in body ? body.colors : undefined;
      const parsed = ThemeColorsSchema.safeParse(wrapped);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid theme: colours must be #rrggbb',
          fields: parsed.error.flatten().fieldErrors,
        });
      }
      const failures = findThemeContrastFailures(parsed.data);
      const first = failures[0];
      if (first) {
        const pair = `${first.foreground} on ${first.background}`;
        return reply.code(400).send({
          error: `Insufficient contrast: ${pair} is ${first.ratio.toFixed(2)}:1, needs ${first.minRatio}:1`,
          pairs: failures.map((f) => `${f.foreground}/${f.background}`),
        });
      }
      writeTheme(opts.db, parsed.data);
      reply.header('Cache-Control', 'no-store');
      return ThemeSchema.parse(load());
    },
  );

  app.delete(
    '/api/admin/theme',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (_request, reply) => {
      resetTheme(opts.db);
      reply.header('Cache-Control', 'no-store');
      return ThemeSchema.parse(load());
    },
  );
}
