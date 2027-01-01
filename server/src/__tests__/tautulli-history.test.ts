import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { WatchHistoryResponseSchema, type AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createTautulliClient } from '../providers/index.js';

const API_KEY = 'tautulli-history-secret-key';

function makeFetch(total: number) {
  return vi.fn<typeof fetch>(async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const start = Number(url.searchParams.get('start') ?? '0');
    const length = Number(url.searchParams.get('length') ?? '25');
    const count = Math.max(0, Math.min(length, total - start));
    const data = Array.from({ length: count }, (_, i) => ({
      row_id: 1000 + start + i,
      title: `Ep ${start + i}`,
      full_title: i === 0 ? `Show - Ep ${start + i}` : '',
      media_type: 'episode',
      date: 1710000000 - (start + i) * 100,
      duration: '1500',
      percent_complete: i === 1 ? 140 : 90,
      player: 'Shield',
    }));
    return new Response(
      JSON.stringify({ response: { result: 'success', data: { data, recordsFiltered: total } } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  });
}

function config() {
  return loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    TAUTULLI_URL: 'http://192.168.1.20:8181',
    TAUTULLI_API_KEY: API_KEY,
  });
}

const user: AuthUser = {
  id: 1,
  plexUserId: 'plex-777',
  authProvider: 'plex',
  subject: null,
  username: 'alice',
  email: 'alice@example.com',
  thumb: null,
  role: 'user',
};

describe('Tautulli paged watch history', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  it('maps rows, pages, and reports hasMore', async () => {
    const fetchMock = makeFetch(30);
    const client = createTautulliClient({ config: config(), fetchImpl: fetchMock });

    const first = WatchHistoryResponseSchema.parse(
      await client.getHistoryForUser(user, { start: 0, length: 25 }),
    );
    expect(first.configured).toBe(true);
    if (!first.configured) return;
    expect(first.items).toHaveLength(25);
    expect(first.hasMore).toBe(true);
    expect(first.items[0]).toEqual({
      id: '1000',
      title: 'Show - Ep 0',
      mediaType: 'episode',
      date: new Date(1710000000 * 1000).toISOString(),
      durationSeconds: 1500,
      percentComplete: 90,
    });
    expect(first.items[1]?.title).toBe('Ep 1');
    expect(first.items[1]?.percentComplete).toBe(100);

    const second = await client.getHistoryForUser(user, { start: 25, length: 25 });
    expect(second.configured && second.items.length).toBe(5);
    expect(second.configured && second.hasMore).toBe(false);

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.searchParams.get('cmd')).toBe('get_history');
    expect(url.searchParams.get('user_id')).toBe('plex-777');
    expect(url.searchParams.get('order_column')).toBe('date');
    expect(url.searchParams.get('order_dir')).toBe('desc');
    expect(new URL(String(fetchMock.mock.calls[1]?.[0])).searchParams.get('start')).toBe('25');
  });

  it('accepts a row with row_id null and gives it a fallback id', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          response: {
            result: 'success',
            data: {
              recordsFiltered: 2,
              data: [
                {
                  row_id: null,
                  title: 'In Progress Ep',
                  full_title: 'Show - In Progress Ep',
                  media_type: 'episode',
                  date: 1710000100,
                  duration: 600,
                  percent_complete: 42,
                },
                {
                  row_id: 2001,
                  title: 'Finished Ep',
                  full_title: 'Show - Finished Ep',
                  media_type: 'episode',
                  date: 1710000000,
                  duration: 1500,
                  percent_complete: 100,
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const client = createTautulliClient({ config: config(), fetchImpl: fetchMock });

    const res = WatchHistoryResponseSchema.parse(
      await client.getHistoryForUser(user, { start: 0, length: 25 }),
    );
    expect(res.configured).toBe(true);
    if (!res.configured) return;
    expect(res.items).toHaveLength(2);
    expect(res.items[0]?.id).toBe('1710000100-0');
    expect(res.items[1]?.id).toBe('2001');
  });

  it('returns configured:false without Tautulli config', async () => {
    const client = createTautulliClient({
      config: loadConfig({ NODE_ENV: 'test', TAUTULLI_URL: '', TAUTULLI_API_KEY: '' }),
      fetchImpl: makeFetch(1),
    });
    const res = await client.getHistoryForUser(user, { start: 0, length: 10 });
    expect(res.configured).toBe(false);
  });

  it('route always uses the caller plexId, ignores client user ids, clamps/validates paging', async () => {
    const cfg = config();
    db = openDatabase(':memory:');
    const u = upsertUser(db, {
      plexUserId: 'plex-777',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const s = createSession(db, { userId: u.id, ttlDays: 7 }, cfg.sessionSecret);
    const cookie = `${SESSION_COOKIE_NAME}=${s.rawToken}`;
    const fetchMock = makeFetch(60);
    app = await buildApp({
      config: cfg,
      db,
      tautulli: createTautulliClient({ config: cfg, fetchImpl: fetchMock }),
      logger: false,
    });

    const unauth = await app.inject({ method: 'GET', url: '/api/stats/me/history' });
    expect(unauth.statusCode).toBe(401);

    const res = await app.inject({
      method: 'GET',
      url: '/api/stats/me/history?start=10&length=50&user_id=other-user&userId=other-user',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = WatchHistoryResponseSchema.parse(res.json());
    expect(body.configured && body.items.length).toBe(50);
    expect(body.configured && body.hasMore).toBe(false);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.searchParams.getAll('user_id')).toEqual(['plex-777']);
    expect(url.searchParams.get('start')).toBe('10');
    expect(url.searchParams.get('length')).toBe('50');

    const tooBig = await app.inject({
      method: 'GET',
      url: '/api/stats/me/history?length=500',
      headers: { cookie },
    });
    expect(tooBig.statusCode).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
