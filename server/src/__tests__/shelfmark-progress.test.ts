import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  BookRequestsListResponseSchema,
  ShelfmarkStatusResponseSchema,
  type BookRequestRecord,
  type CreateBookRequest,
  type ShelfmarkQueueItem,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createBookRequest } from '../db/bookRequests.js';
import { createBookMetadataClient } from '../providers/index.js';
import { attachDownloads } from '../services/bookDownloadProgress.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

function input(title: string, authors: string[]): CreateBookRequest {
  return {
    kind: 'ebook',
    externalId: null,
    provider: null,
    title,
    authors,
    publishYear: null,
    isbn: null,
    coverUrl: null,
    seriesName: null,
    seriesPosition: null,
    sourceUrl: null,
    note: '',
  };
}

function queueFetch(failing: boolean): typeof fetch {
  return vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/api/status')) {
      if (failing) return new Response('Bad Gateway', { status: 502 });
      return new Response(
        JSON.stringify({
          downloading: {
            'dl-1': { title: 'Dune', author: 'Frank Herbert', progress: 42, format: 'epub' },
            'dl-2': { title: 'Secret Other Title', author: 'Other Person', progress: 10 },
          },
          queued: {},
          locating: {},
          resolving: {},
          complete: {},
          error: {},
          cancelled: {},
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  });
}

describe('Shelfmark queue visibility and per-user download progress', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    if (db) db.close();
    db = undefined;
  });

  async function setup(failing = false) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SHELFMARK_URL: 'http://192.168.1.10:8084',
      SHELFMARK_API_KEY: 'shelfmark-secret-key',
    });
    const database = openDatabase(':memory:');
    db = database;
    const mk = (plexUserId: string, username: string, role: 'admin' | 'user') => {
      const user = upsertUser(database, {
        plexUserId,
        username,
        email: `${username}@example.com`,
        thumb: null,
        role,
      });
      const session = createSession(database, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
      return { user, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
    };
    const reader = mk('1', 'reader', 'user');
    const other = mk('2', 'other', 'user');
    const admin = mk('3', 'boss', 'admin');
    app = await buildApp({
      config,
      db: database,
      bookMetadata: createBookMetadataClient({ config, fetchImpl: queueFetch(failing) }),
      logger: false,
    });
    return { app, database, reader, other, admin };
  }

  it('restricts the raw Shelfmark queue to admins', async () => {
    const { app: server, reader, admin } = await setup();
    const denied = await server.inject({
      method: 'GET',
      url: '/api/requests/books/shelfmark-status',
      headers: { cookie: reader.cookie },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.body).not.toContain('Secret Other Title');

    const ok = await server.inject({
      method: 'GET',
      url: '/api/requests/books/shelfmark-status',
      headers: { cookie: admin.cookie },
    });
    expect(ok.statusCode).toBe(200);
    expect(ShelfmarkStatusResponseSchema.parse(ok.json()).items).toHaveLength(2);
  });

  it('attaches progress only to the signed-in user own matching requests', async () => {
    const { app: server, database, reader, other } = await setup();
    createBookRequest(
      database,
      reader.user,
      input('Dune', ['Frank Herbert']),
      { status: 'approved' },
    );
    createBookRequest(
      database,
      other.user,
      input('Secret Other Title', ['Other Person']),
      { status: 'approved' },
    );

    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/books',
      headers: { cookie: reader.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('Secret Other Title');
    expect(res.body).not.toContain('Other Person');
    const body = BookRequestsListResponseSchema.parse(res.json());
    expect(body.requests).toHaveLength(1);
    expect(body.requests[0]?.download).toEqual({
      status: 'downloading',
      progress: 42,
      statusMessage: null,
    });
  });

  it('still lists requests with download null when Shelfmark is down', async () => {
    const { app: server, database, reader } = await setup(true);
    createBookRequest(
      database,
      reader.user,
      input('Dune', ['Frank Herbert']),
      { status: 'approved' },
    );
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/books',
      headers: { cookie: reader.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = BookRequestsListResponseSchema.parse(res.json());
    expect(body.requests[0]?.download).toBeNull();
  });
});

describe('attachDownloads', () => {
  const base: BookRequestRecord = {
    id: 1,
    userId: 1,
    username: 'reader',
    requestedBy: 'reader',
    requestedByViewer: true,
    kind: 'ebook',
    externalId: null,
    title: 'Dune',
    authors: ['Frank Herbert'],
    publishYear: null,
    isbn: null,
    coverUrl: null,
    status: 'approved',
    note: '',
    download: null,
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
  const item = (id: string, title: string, author: string | null): ShelfmarkQueueItem => ({
    id,
    title,
    author,
    status: 'downloading',
    progress: 50,
    format: null,
    statusMessage: null,
  });

  it('does not match when the author surname differs', () => {
    const out = attachDownloads([base], [item('a', 'Dune', 'Someone Else')]);
    expect(out[0]?.download).toBeNull();
  });

  it('does not attach to non-approved requests', () => {
    const out = attachDownloads([{ ...base, status: 'pending' }], [item('a', 'Dune', 'Frank Herbert')]);
    expect(out[0]?.download).toBeNull();
  });

  it('uses each queue item at most once', () => {
    const out = attachDownloads(
      [base, { ...base, id: 2 }],
      [item('a', 'Dune', 'Frank Herbert')],
    );
    expect(out[0]?.download?.progress).toBe(50);
    expect(out[1]?.download).toBeNull();
  });
});
