import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  contrastRatio,
  DEFAULT_THEME_COLORS,
  ThemeSchema,
  THEME_COLOR_KEYS,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function setup() {
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
  const db = openDatabase(':memory:');
  const actor = (plexUserId: string, role: 'user' | 'admin') => {
    const user = upsertUser(db, { plexUserId, username: `u${plexUserId}`, email: null, thumb: null, role });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    return {
      withCsrf: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, [CSRF_HEADER_NAME]: session.csrfToken },
      noCsrf: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    };
  };
  app = await buildApp({ config, db, logger: false });
  return { app, db, admin: actor('1', 'admin'), user: actor('2', 'user') };
}

describe('theme routes', () => {
  it('serves an empty theme publicly (no session) with cache headers', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/theme' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(ThemeSchema.parse(res.json())).toEqual({ colors: {}, updatedAt: null });
  });

  it('admin saves a theme, normalising hex case, and the public read returns it', async () => {
    const h = await setup();
    const put = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/theme',
      headers: h.admin.withCsrf,
      payload: { colors: { accent: '#00AAFF', canvas: '#000000' } },
    });
    expect(put.statusCode).toBe(200);
    const read = await h.app.inject({ method: 'GET', url: '/api/theme' });
    const theme = ThemeSchema.parse(read.json());
    expect(theme.colors).toEqual({ accent: '#00aaff', canvas: '#000000' });
    expect(theme.updatedAt).not.toBeNull();
  });

  it('rejects non-admin (403), anonymous (401) and missing CSRF (403)', async () => {
    const h = await setup();
    const payload = { colors: { accent: '#00aaff' } };
    expect((await h.app.inject({ method: 'PUT', url: '/api/admin/theme', headers: h.user.withCsrf, payload })).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'PUT', url: '/api/admin/theme', payload })).statusCode).toBe(401);
    expect((await h.app.inject({ method: 'PUT', url: '/api/admin/theme', headers: h.admin.noCsrf, payload })).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'DELETE', url: '/api/admin/theme', headers: h.admin.noCsrf })).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'DELETE', url: '/api/admin/theme', headers: h.user.withCsrf })).statusCode).toBe(403);
    const read = await h.app.inject({ method: 'GET', url: '/api/theme' });
    expect(ThemeSchema.parse(read.json()).colors).toEqual({});
  });

  it.each([
    ['named colour', { accent: 'red' }],
    ['short hex', { accent: '#fff' }],
    ['alpha hex', { accent: '#ffffff80' }],
    ['css injection', { accent: '#ffffff; background:url(//evil)' }],
    ['rgb()', { accent: 'rgb(0,0,0)' }],
    ['unknown key', { 'text-black': '#000000' }],
    ['non-string', { accent: 123 }],
  ])('rejects %s with 400 and stores nothing', async (_name, colors) => {
    const h = await setup();
    const res = await h.app.inject({ method: 'PUT', url: '/api/admin/theme', headers: h.admin.withCsrf, payload: { colors } });
    expect(res.statusCode).toBe(400);
    const read = await h.app.inject({ method: 'GET', url: '/api/theme' });
    expect(ThemeSchema.parse(read.json()).colors).toEqual({});
  });

  it('rejects a missing colors envelope', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'PUT', url: '/api/admin/theme', headers: h.admin.withCsrf, payload: { accent: '#00aaff' } });
    expect(res.statusCode).toBe(400);
  });

  it.each([
    ['text-primary on canvas', { 'text-primary': '#222222' }, 'text-primary on canvas'],
    ['text-secondary on canvas', { 'text-secondary': '#111111' }, 'text-secondary on canvas'],
    ['accent on canvas', { accent: '#0c0c0c' }, 'accent on canvas'],
    ['light canvas with default white text', { canvas: '#f5f5f5' }, 'text-primary on canvas'],
  ])('enforces contrast: %s', async (_name, colors, pair) => {
    const h = await setup();
    const res = await h.app.inject({ method: 'PUT', url: '/api/admin/theme', headers: h.admin.withCsrf, payload: { colors } });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: string }>().error).toContain(pair);
    const read = await h.app.inject({ method: 'GET', url: '/api/theme' });
    expect(ThemeSchema.parse(read.json()).colors).toEqual({});
  });

  it('accepts a coherent light theme', async () => {
    const h = await setup();
    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/theme',
      headers: h.admin.withCsrf,
      payload: { colors: { canvas: '#ffffff', 'text-primary': '#111111', 'text-secondary': '#444444', accent: '#0050b3' } },
    });
    expect(res.statusCode).toBe(200);
  });

  it('PUT replaces the whole override set, and DELETE resets to default', async () => {
    const h = await setup();
    await h.app.inject({ method: 'PUT', url: '/api/admin/theme', headers: h.admin.withCsrf, payload: { colors: { accent: '#00aaff' } } });
    await h.app.inject({ method: 'PUT', url: '/api/admin/theme', headers: h.admin.withCsrf, payload: { colors: { info: '#123456' } } });
    let read = ThemeSchema.parse((await h.app.inject({ method: 'GET', url: '/api/theme' })).json());
    expect(read.colors).toEqual({ info: '#123456' });
    const del = await h.app.inject({ method: 'DELETE', url: '/api/admin/theme', headers: h.admin.withCsrf });
    expect(del.statusCode).toBe(200);
    read = ThemeSchema.parse((await h.app.inject({ method: 'GET', url: '/api/theme' })).json());
    expect(read).toEqual({ colors: {}, updatedAt: null });
  });

  it('falls back to the default theme when the stored row is corrupt', async () => {
    const h = await setup();
    h.db.prepare("INSERT INTO app_theme (id, colors_json, updated_at) VALUES (1, ?, ?)").run('{"accent":"red"}', 'now');
    const res = await h.app.inject({ method: 'GET', url: '/api/theme' });
    expect(res.statusCode).toBe(200);
    expect(ThemeSchema.parse(res.json()).colors).toEqual({});
  });
});

describe('theme defaults', () => {
  it('has a default for every key and all defaults meet the contrast rules', () => {
    for (const key of THEME_COLOR_KEYS) expect(DEFAULT_THEME_COLORS[key]).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 0);
    expect(contrastRatio(DEFAULT_THEME_COLORS['text-primary'], DEFAULT_THEME_COLORS.canvas)).toBeGreaterThan(4.5);
    expect(contrastRatio(DEFAULT_THEME_COLORS['text-secondary'], DEFAULT_THEME_COLORS.canvas)).toBeGreaterThan(3);
    expect(contrastRatio(DEFAULT_THEME_COLORS.accent, DEFAULT_THEME_COLORS.canvas)).toBeGreaterThan(3);
  });
});
