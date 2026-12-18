import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { MusicRequestsListResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createTrackseerrClient } from '../providers/index.js';
import type { LookupAllFn } from '../security/publicUrl.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

describe('TrackSeerr request ownership and notification channel validation', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (db) {
      db.close();
      db = undefined;
    }
  });

  async function setupApp(opts: {
    readonly trackseerrFetch?: typeof fetch;
    readonly webhookLookup?: LookupAllFn;
  }): Promise<{ app: FastifyInstance; headers: Record<string, string> }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      trackseerr: createTrackseerrClient({ config, fetchImpl: opts.trackseerrFetch }),
      ...(opts.webhookLookup ? { webhookLookup: opts.webhookLookup } : {}),
      logger: false,
    });
    return {
      app,
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
        [CSRF_HEADER_NAME]: session.csrfToken,
      },
    };
  }

  function row(id: string, userId?: string): Record<string, unknown> {
    return {
      id,
      ...(userId !== undefined ? { user_id: userId } : {}),
      item_type: 'album',
      title: `Album ${id}`,
      artist: 'X',
      status: 'pending',
    };
  }

  describe('deleteRequest lookup (#2)', () => {
    it('finds an owned request that is beyond the first upstream page', async () => {
      const deleted: string[] = [];
      const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        if (init?.method === 'DELETE' && url.pathname === '/api/requests/old-1') {
          deleted.push(url.pathname);
          return new Response('{}', { status: 200, headers: JSON_HEADERS });
        }
        if (url.pathname === '/api/requests') {
          const page = Number(url.searchParams.get('page') ?? '1');
          const size = Number(url.searchParams.get('page_size') ?? '50');
          const fillers = Array.from({ length: size }, (_, i) => row(`f-${page}-${i}`, '55501'));
          const rows = page === 2 ? [row('old-1', '55501')] : fillers;
          return new Response(JSON.stringify({ requests: rows, total: size + 1 }), {
            status: 200,
            headers: JSON_HEADERS,
          });
        }
        return new Response('{}', { status: 404 });
      });
      const { app: server, headers } = await setupApp({ trackseerrFetch });
      const res = await server.inject({
        method: 'DELETE',
        url: '/api/requests/music/requests/old-1',
        headers,
      });
      expect(res.statusCode).toBe(200);
      expect(deleted).toEqual(['/api/requests/old-1']);
    });

    it('still refuses a request owned by someone else with 403 and never deletes', async () => {
      const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        if (init?.method === 'DELETE') {
          throw new Error('must not delete');
        }
        if (url.pathname === '/api/requests') {
          return new Response(JSON.stringify({ requests: [row('theirs', '99999')], total: 1 }), {
            status: 200,
            headers: JSON_HEADERS,
          });
        }
        return new Response('{}', { status: 404 });
      });
      const { app: server, headers } = await setupApp({ trackseerrFetch });
      const res = await server.inject({
        method: 'DELETE',
        url: '/api/requests/music/requests/theirs',
        headers,
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('listing ownership filter (#14)', () => {
    it('drops records with no owner for non-admin listings', async () => {
      const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/requests') {
          return new Response(
            JSON.stringify({
              requests: [row('mine', '55501'), row('orphan'), row('theirs', '99999')],
            }),
            { status: 200, headers: JSON_HEADERS },
          );
        }
        return new Response('{}', { status: 404 });
      });
      const { app: server, headers } = await setupApp({ trackseerrFetch });
      const res = await server.inject({
        method: 'GET',
        url: '/api/requests/music/requests',
        headers,
      });
      expect(res.statusCode).toBe(200);
      const list = MusicRequestsListResponseSchema.parse(res.json());
      expect(list.requests.map((r) => r.id)).toEqual(['mine']);
    });
  });

  describe('notification channel validation (#6)', () => {
    const publicLookup: LookupAllFn = async () => [{ address: '162.159.135.232', family: 4 }];

    function setupChannelApp(): Promise<{
      app: FastifyInstance;
      headers: Record<string, string>;
      upstream: ReturnType<typeof vi.fn<typeof fetch>>;
    }> {
      const upstream = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/account/notifications/channels' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({ id: 'uchan-1', name: 'n', channel_type: 'discord', enabled: true, events: [] }),
            { status: 200, headers: JSON_HEADERS },
          );
        }
        return new Response('{}', { status: 404 });
      });
      return setupApp({ trackseerrFetch: upstream, webhookLookup: publicLookup }).then((r) => ({
        ...r,
        upstream,
      }));
    }

    async function post(
      ctx: { app: FastifyInstance; headers: Record<string, string> },
      path: string,
      payload: unknown,
    ): Promise<number> {
      const res = await ctx.app.inject({
        method: 'POST',
        url: `/api/account/trackseerr/notifications/channels${path}`,
        headers: ctx.headers,
        payload: payload as Record<string, unknown>,
      });
      return res.statusCode;
    }

    const goodUrl = 'https://discord.com/api/webhooks/1/abc';

    it('rejects a channel type TrackSeerr does not allow', async () => {
      const ctx = await setupChannelApp();
      expect(
        await post(ctx, '', { name: 'n', type: 'email', config: { webhook_url: goodUrl } }),
      ).toBe(400);
      expect(ctx.upstream).not.toHaveBeenCalled();
    });

    it('rejects private and non-allowlisted URLs on create and test', async () => {
      const ctx = await setupChannelApp();
      for (const url of [
        'https://169.254.169.254/latest',
        'https://10.0.0.5/hook',
        'http://discord.com/api/webhooks/1/abc',
        'https://internal.example.com/hook',
      ]) {
        expect(await post(ctx, '', { name: 'n', type: 'webhook', config: { webhook_url: url } })).toBe(
          400,
        );
        expect(await post(ctx, '/test', { type: 'webhook', config: { webhook_url: url } })).toBe(400);
      }
      expect(ctx.upstream).not.toHaveBeenCalled();
    });

    it('rejects an allowlisted host that resolves to a private address', async () => {
      const upstream = vi.fn<typeof fetch>();
      const ctx = await setupApp({
        trackseerrFetch: upstream,
        webhookLookup: async () => [{ address: '10.0.0.9', family: 4 }],
      });
      expect(
        await post(ctx, '', { name: 'n', type: 'discord', config: { webhook_url: goodUrl } }),
      ).toBe(400);
      expect(upstream).not.toHaveBeenCalled();
    });

    it('rejects oversize config values and unknown config keys', async () => {
      const ctx = await setupChannelApp();
      expect(
        await post(ctx, '', {
          name: 'n',
          type: 'webhook',
          config: { webhook_url: goodUrl, secret_header: 'x'.repeat(5000) },
        }),
      ).toBe(400);
      expect(
        await post(ctx, '', {
          name: 'n',
          type: 'discord',
          config: { webhook_url: goodUrl, webhookUrl: 'https://10.0.0.1/x' },
        }),
      ).toBe(400);
      expect(
        await post(ctx, '', {
          name: 'n',
          type: 'telegram',
          config: { bot_token: 't', chat_id: '1', extra: 'y' },
        }),
      ).toBe(400);
      expect(ctx.upstream).not.toHaveBeenCalled();
    });

    it('forwards a valid channel upstream', async () => {
      const ctx = await setupChannelApp();
      expect(
        await post(ctx, '', { name: 'n', type: 'discord', config: { webhook_url: goodUrl } }),
      ).toBe(201);
      expect(ctx.upstream).toHaveBeenCalledTimes(1);
      expect(
        await post(ctx, '', {
          name: 'tg',
          type: 'telegram',
          config: { bot_token: 'abc', chat_id: '12345' },
        }),
      ).toBe(201);
    });
  });
});
