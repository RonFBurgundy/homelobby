import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import { loadConfig } from '../config.js';
import { getUserById, openDatabase, runMigrations, upsertUser } from '../db/index.js';
import {
  clearSessionCookie,
  createAuthPreHandlers,
  createSession,
  CSRF_HEADER_NAME,
  getSessionByToken,
  LAST_SEEN_WRITE_INTERVAL_MS,
  pruneExpiredSessions,
  revokeAllUserSessions,
  revokeSession,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  verifyCsrfToken,
} from '../security/sessions.js';

describe('db and sessions', () => {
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

  it('migrations are idempotent and enable foreign keys', () => {
    db = openDatabase(':memory:');

    const fkRow = db.pragma('foreign_keys', { simple: true });
    expect(fkRow).toBe(1);

    // Second run must be a no-op without throwing
    runMigrations(db);

    const migrations = db
      .prepare<[], { version: number; name: string }>(
        'SELECT version, name FROM schema_migrations ORDER BY version',
      )
      .all();
    expect(migrations).toEqual([
      { version: 1, name: '001_users_and_sessions' },
      { version: 2, name: '002_services' },
      { version: 3, name: '003_upgrades_and_donations' },
      { version: 4, name: '004_service_categories_and_links' },
      { version: 5, name: '005_book_user_activity' },
      { version: 6, name: '006_book_requests' },
      { version: 7, name: '007_ereader_devices' },
      { version: 8, name: '008_user_discover_layout' },
      { version: 9, name: '009_media_issues' },
      { version: 10, name: '010_user_preferences' },
      { version: 11, name: '011_book_requests_library_checked' },
      { version: 12, name: '012_local_request_ledger' },
      { version: 13, name: '013_user_notifications' },
      { version: 14, name: '014_external_identities' },
      { version: 15, name: '015_request_status_snapshots' },
      { version: 16, name: '016_user_webhooks' },
      { version: 17, name: '017_watcher_identity_hardening' },
      { version: 18, name: '018_onboarding' },
      { version: 19, name: '019_library_title_index' },
      { version: 20, name: '020_book_request_available_notified' },
      { version: 21, name: '021_plex_identity_signin_source' },
      { version: 22, name: '022_app_theme' },
      { version: 23, name: '023_app_settings' },
      { version: 24, name: '024_user_feature_denials' },
      { version: 25, name: '025_saved_items' },
      { version: 26, name: '026_library_genre_index' },
      { version: 27, name: '027_user_feature_denials_identity' },
      { version: 28, name: '028_library_series_index' },
      { version: 29, name: '029_library_series_position' },
      { version: 30, name: '030_onboarding_custom' },
      { version: 31, name: '031_auth_identities' },
      { version: 32, name: '032_library_title_index_title' },
      { version: 33, name: '033_feature_denials_subject' },
      { version: 34, name: '034_library_item_records' },
      { version: 35, name: '035_services_app_links' },
      { version: 36, name: '036_announcements' },
      { version: 37, name: '037_book_request_fulfilment' },
      { version: 38, name: '038_auth_provider_settings' },
      { version: 41, name: '041_user_totp' },
      { version: 44, name: '044_library_external_refs' },
      { version: 45, name: '045_identity_hardening' },
      { version: 46, name: '046_service_allowed_subjects' },
      { version: 50, name: '050_admin_bootstrap' },
      { version: 55, name: '055_library_series_lookups' },
      { version: 56, name: '056_service_launch_link_visibility' },
      { version: 57, name: '057_onboarding_placements_override' },
      { version: 58, name: '058_media_issues_kinds' },
      { version: 59, name: '059_watchlist_items' },
      { version: 60, name: '060_plex_user_tokens' },
      { version: 61, name: '061_watchlist_imports' },
      { version: 62, name: '062_plex_resign_in' },
      { version: 63, name: '063_media_issues_poster' },
      { version: 64, name: '064_plex_reports' },
      { version: 65, name: '065_plex_reports_notify' },
      { version: 66, name: '066_issue_target_hints' },
      { version: 67, name: '067_user_activity_events' },
      { version: 68, name: '068_book_bookmarks_to_saved_items' },
      { version: 69, name: '069_library_title_index_author_key' },
      { version: 70, name: '070_activity_events_backfill' },
    ]);

    const seriesCols = db
      .prepare<[], { name: string }>('PRAGMA table_info(library_series_index)')
      .all()
      .map((c) => c.name);
    expect(seriesCols).toContain('series_position');

    const titleCols = db
      .prepare<[], { name: string }>('PRAGMA table_info(library_title_index)')
      .all()
      .map((c) => c.name);
    expect(titleCols).toContain('title');
  });

  it('adds library_title_index.title to a database already at migration 31, keeping rows', () => {
    db = openDatabase(':memory:');
    db.exec(`
      ALTER TABLE library_title_index DROP COLUMN title;
      DELETE FROM schema_migrations WHERE version = 32;
      INSERT INTO library_title_index (source_id, format, external_id, norm_title, norm_author, updated_at)
        VALUES ('s', 'ebook', '1', 'dune', 'frank herbert', '2026-01-01T00:00:00.000Z');
    `);

    runMigrations(db);

    const row = db
      .prepare<[], { external_id: string; title: string | null }>(
        'SELECT external_id, title FROM library_title_index',
      )
      .get();
    expect(row).toEqual({ external_id: '1', title: null });
  });

  it('upsertUser creates and updates user role/profile without duplicating', () => {
    db = openDatabase(':memory:');

    const created = upsertUser(db, {
      plexUserId: 'plex-123',
      username: 'alice',
      email: 'alice@example.com',
      thumb: 'https://plex.tv/avatar1.png',
      role: 'user',
    });

    expect(created.id).toBeGreaterThan(0);
    expect(created.plexUserId).toBe('plex-123');
    expect(created.role).toBe('user');

    const updated = upsertUser(db, {
      plexUserId: 'plex-123',
      username: 'alice-admin',
      email: null,
      thumb: 'https://plex.tv/avatar2.png',
      role: 'admin',
    });

    expect(updated.id).toBe(created.id);
    expect(updated.username).toBe('alice-admin');
    expect(updated.email).toBeNull();
    expect(updated.role).toBe('admin');

    const countRow = db
      .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM users')
      .get();
    expect(countRow?.count).toBe(1);

    const fetched = getUserById(db, created.id);
    expect(fetched).toEqual(updated);
    expect(getUserById(db, 9999)).toBeNull();
  });

  it('createSession stores hashed token only and getSessionByToken returns user and csrfToken', () => {
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-456',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });

    const created = createSession(db, {
      userId: user.id,
      ttlDays: 14,
      userAgent: 'Vitest/1.0',
      ipAddress: '127.0.0.1',
    });

    expect(created.rawToken).toHaveLength(64);
    expect(created.csrfToken).toHaveLength(64);

    const rows = db
      .prepare<[], { token_hash: string; csrf_token: string }>(
        'SELECT token_hash, csrf_token FROM sessions',
      )
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash).not.toBe(created.rawToken);
    expect(rows[0]?.token_hash).toHaveLength(64);

    const session = getSessionByToken(db, created.rawToken);
    expect(session).not.toBeNull();
    expect(session?.user).toEqual(user);
    expect(session?.csrfToken).toBe(created.csrfToken);
    expect(getSessionByToken(db, 'nonexistent-token')).toBeNull();
    expect(getSessionByToken(db, '')).toBeNull();
  });

  it('getSessionByToken rejects expired session and removes it from database', () => {
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-exp',
      username: 'charlie',
      email: null,
      thumb: null,
      role: 'user',
    });

    const created = createSession(db, { userId: user.id, ttlDays: 1 });
    const future = new Date(Date.now() + 2 * 86_400_000);

    expect(getSessionByToken(db, created.rawToken, future)).toBeNull();

    const remaining = db
      .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM sessions')
      .get();
    expect(remaining?.count).toBe(0);
  });

  it('revokeSession and revokeAllUserSessions invalidate sessions cleanly', () => {
    db = openDatabase(':memory:');
    const user1 = upsertUser(db, {
      plexUserId: 'plex-u1',
      username: 'u1',
      email: null,
      thumb: null,
      role: 'user',
    });
    const user2 = upsertUser(db, {
      plexUserId: 'plex-u2',
      username: 'u2',
      email: null,
      thumb: null,
      role: 'admin',
    });

    const s1 = createSession(db, { userId: user1.id, ttlDays: 7 });
    const s2 = createSession(db, { userId: user1.id, ttlDays: 7 });
    const s3 = createSession(db, { userId: user2.id, ttlDays: 7 });

    expect(revokeSession(db, s1.rawToken)).toBe(true);
    expect(revokeSession(db, s1.rawToken)).toBe(false);
    expect(getSessionByToken(db, s1.rawToken)).toBeNull();
    expect(getSessionByToken(db, s2.rawToken)).not.toBeNull();

    const removed = revokeAllUserSessions(db, user1.id);
    expect(removed).toBe(1);
    expect(getSessionByToken(db, s2.rawToken)).toBeNull();
    expect(getSessionByToken(db, s3.rawToken)).not.toBeNull();
  });

  it('pruneExpiredSessions removes only expired rows', () => {
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-prune',
      username: 'pruner',
      email: null,
      thumb: null,
      role: 'user',
    });

    const shortSession = createSession(db, { userId: user.id, ttlDays: 1 });
    const longSession = createSession(db, { userId: user.id, ttlDays: 14 });

    const twoDaysLater = new Date(Date.now() + 2 * 86_400_000);
    const pruned = pruneExpiredSessions(db, twoDaysLater);
    expect(pruned).toBe(1);

    expect(getSessionByToken(db, shortSession.rawToken, twoDaysLater)).toBeNull();
    expect(getSessionByToken(db, longSession.rawToken, twoDaysLater)).not.toBeNull();
  });

  it('verifyCsrfToken accepts exact match and rejects missing, empty, or mismatched tokens', () => {
    expect(verifyCsrfToken('abc123', 'abc123')).toBe(true);
    expect(verifyCsrfToken('abc123', undefined)).toBe(false);
    expect(verifyCsrfToken('abc123', '')).toBe(false);
    expect(verifyCsrfToken('', '')).toBe(false);
    expect(verifyCsrfToken('abc123', 'abc124')).toBe(false);
    expect(verifyCsrfToken('abc123', 'abc1234')).toBe(false);
  });

  it('requireAuth, requireAdmin, and requireCsrf enforce 401/403/200 on Fastify routes', async () => {
    db = openDatabase(':memory:');
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });

    const regularUser = upsertUser(db, {
      plexUserId: 'plex-reg',
      username: 'regular',
      email: null,
      thumb: null,
      role: 'user',
    });
    const adminUser = upsertUser(db, {
      plexUserId: 'plex-adm',
      username: 'admin',
      email: null,
      thumb: null,
      role: 'admin',
    });

    const regularSession = createSession(db, { userId: regularUser.id, ttlDays: 14 });
    const adminSession = createSession(db, { userId: adminUser.id, ttlDays: 14 });

    app = Fastify({ logger: false });
    await app.register(cookie, { secret: config.sessionSecret });

    const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(db);

    app.get('/protected', { preHandler: [requireAuth] }, async (req) => ({
      userId: req.authSession?.user.id,
    }));

    app.get('/admin-only', { preHandler: [requireAuth, requireAdmin] }, async () => ({
      ok: true,
    }));

    app.post('/mutate', { preHandler: [requireAuth, requireCsrf] }, async () => ({
      mutated: true,
    }));

    app.post('/login-cookie', async (req, reply) => {
      setSessionCookie(req, reply, regularSession.rawToken, config);
      return { ok: true };
    });

    app.post('/logout-cookie', async (req, reply) => {
      clearSessionCookie(req, reply, config);
      return { ok: true };
    });

    // Unauthenticated -> 401
    const unauthRes = await app.inject({ method: 'GET', url: '/protected' });
    expect(unauthRes.statusCode).toBe(401);

    // Invalid cookie -> 401
    const badCookieRes = await app.inject({
      method: 'GET',
      url: '/protected',
      cookies: { [SESSION_COOKIE_NAME]: 'invalid-token' },
    });
    expect(badCookieRes.statusCode).toBe(401);

    // Valid regular user -> 200 on /protected, 403 on /admin-only
    const userRes = await app.inject({
      method: 'GET',
      url: '/protected',
      cookies: { [SESSION_COOKIE_NAME]: regularSession.rawToken },
    });
    expect(userRes.statusCode).toBe(200);
    expect(userRes.json()).toEqual({ userId: regularUser.id });

    const forbiddenAdminRes = await app.inject({
      method: 'GET',
      url: '/admin-only',
      cookies: { [SESSION_COOKIE_NAME]: regularSession.rawToken },
    });
    expect(forbiddenAdminRes.statusCode).toBe(403);

    // Valid admin -> 200 on /admin-only
    const okAdminRes = await app.inject({
      method: 'GET',
      url: '/admin-only',
      cookies: { [SESSION_COOKIE_NAME]: adminSession.rawToken },
    });
    expect(okAdminRes.statusCode).toBe(200);

    // CSRF missing/mismatch -> 403; valid -> 200
    const noCsrfRes = await app.inject({
      method: 'POST',
      url: '/mutate',
      cookies: { [SESSION_COOKIE_NAME]: regularSession.rawToken },
    });
    expect(noCsrfRes.statusCode).toBe(403);

    const badCsrfRes = await app.inject({
      method: 'POST',
      url: '/mutate',
      cookies: { [SESSION_COOKIE_NAME]: regularSession.rawToken },
      headers: { [CSRF_HEADER_NAME]: 'wrong-token' },
    });
    expect(badCsrfRes.statusCode).toBe(403);

    const okCsrfRes = await app.inject({
      method: 'POST',
      url: '/mutate',
      cookies: { [SESSION_COOKIE_NAME]: regularSession.rawToken },
      headers: { [CSRF_HEADER_NAME]: regularSession.csrfToken },
    });
    expect(okCsrfRes.statusCode).toBe(200);
    expect(okCsrfRes.json()).toEqual({ mutated: true });

    // Cookie helpers set and clear HttpOnly SameSite=Lax cookies
    const setCookieRes = await app.inject({ method: 'POST', url: '/login-cookie' });
    expect(setCookieRes.statusCode).toBe(200);
    const setHeader = setCookieRes.headers['set-cookie'];
    expect(String(setHeader)).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(String(setHeader)).toContain('HttpOnly');
    expect(String(setHeader)).toContain('SameSite=Lax');

    const clearCookieRes = await app.inject({ method: 'POST', url: '/logout-cookie' });
    expect(clearCookieRes.statusCode).toBe(200);
    expect(String(clearCookieRes.headers['set-cookie'])).toContain(`${SESSION_COOKIE_NAME}=;`);
  });

  it('isolates HMAC-peppered sessions by sessionSecret', () => {
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-hmac',
      username: 'hmac-user',
      email: null,
      thumb: null,
      role: 'user',
    });

    const secretA = 'super-secret-pepper-alpha-1234';
    const secretB = 'super-secret-pepper-bravo-5678';
    const created = createSession(db, { userId: user.id, ttlDays: 14 }, secretA);

    const now = new Date();
    expect(getSessionByToken(db, created.rawToken, now, secretA)?.user.id).toBe(user.id);
    expect(getSessionByToken(db, created.rawToken, now, secretB)).toBeNull();
    expect(getSessionByToken(db, created.rawToken, now)).toBeNull();

    expect(revokeSession(db, created.rawToken, secretB)).toBe(false);
    expect(revokeSession(db, created.rawToken, secretA)).toBe(true);
    expect(getSessionByToken(db, created.rawToken, now, secretA)).toBeNull();
  });

  it('throttles last_seen_at writes to at most once per minute', () => {
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-throttle',
      username: 'throttle-user',
      email: null,
      thumb: null,
      role: 'user',
    });

    const created = createSession(db, { userId: user.id, ttlDays: 14 });
    const t0 = new Date('2026-06-01T12:00:00.000Z');
    db.prepare('UPDATE sessions SET last_seen_at = ?').run(t0.toISOString());

    const prepareSpy = vi.spyOn(db, 'prepare');

    // Two lookups within 60 s should not issue any last_seen_at UPDATE
    expect(getSessionByToken(db, created.rawToken, new Date(t0.getTime() + 10_000))).not.toBeNull();
    expect(getSessionByToken(db, created.rawToken, new Date(t0.getTime() + 50_000))).not.toBeNull();
    const withinWindowUpdates = prepareSpy.mock.calls.filter(([sql]) =>
      String(sql).includes('UPDATE sessions SET last_seen_at'),
    );
    expect(withinWindowUpdates).toHaveLength(0);

    // A lookup at or past 60 s issues one UPDATE, and another right after does not
    const tPast = new Date(t0.getTime() + LAST_SEEN_WRITE_INTERVAL_MS);
    expect(getSessionByToken(db, created.rawToken, tPast)).not.toBeNull();
    expect(getSessionByToken(db, created.rawToken, new Date(tPast.getTime() + 5_000))).not.toBeNull();
    const totalUpdates = prepareSpy.mock.calls.filter(([sql]) =>
      String(sql).includes('UPDATE sessions SET last_seen_at'),
    );
    expect(totalUpdates).toHaveLength(1);
    const stored = db.prepare<[], { last_seen_at: string }>('SELECT last_seen_at FROM sessions').get();
    expect(stored?.last_seen_at).toBe(tPast.toISOString());
  });
});
