import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  LocalMediaIssueRecordSchema,
  LocalMediaIssuesResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

interface TestActor {
  readonly userId: number;
  readonly username: string;
  readonly cookieHeader: string;
  readonly csrfToken: string;
}

describe('Local Book & Audiobook media issues routes', () => {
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

  async function setupApp(): Promise<{
    app: FastifyInstance;
    alice: TestActor;
    bob: TestActor;
    admin: TestActor;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
    });
    db = openDatabase(':memory:');

    const aliceUser = upsertUser(db, {
      plexUserId: '77001',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const bobUser = upsertUser(db, {
      plexUserId: '77002',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });
    const adminUser = upsertUser(db, {
      plexUserId: '77003',
      username: 'adminuser',
      email: 'admin@example.com',
      thumb: null,
      role: 'admin',
    });

    const aliceSession = createSession(db, { userId: aliceUser.id, ttlDays: 7 }, config.sessionSecret);
    const bobSession = createSession(db, { userId: bobUser.id, ttlDays: 7 }, config.sessionSecret);
    const adminSession = createSession(db, { userId: adminUser.id, ttlDays: 7 }, config.sessionSecret);

    app = await buildApp({
      config,
      db,
      logger: false,
    });

    return {
      app,
      alice: {
        userId: aliceUser.id,
        username: aliceUser.username,
        cookieHeader: `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}`,
        csrfToken: aliceSession.csrfToken,
      },
      bob: {
        userId: bobUser.id,
        username: bobUser.username,
        cookieHeader: `${SESSION_COOKIE_NAME}=${bobSession.rawToken}`,
        csrfToken: bobSession.csrfToken,
      },
      admin: {
        userId: adminUser.id,
        username: adminUser.username,
        cookieHeader: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}`,
        csrfToken: adminSession.csrfToken,
      },
    };
  }

  it('allows a regular user to create book and audiobook issues and list their own issues', async () => {
    const { app: server, alice } = await setupApp();

    const bookRes = await server.inject({
      method: 'POST',
      url: '/api/requests/books/issues',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: {
        domain: 'book',
        mediaId: 'calibre-42',
        title: 'Dune',
        author: 'Frank Herbert',
        issueType: 'corrupt_file',
        message: 'EPUB fails to open past chapter 3.',
      },
    });

    expect(bookRes.statusCode).toBe(201);
    const bookIssue = LocalMediaIssueRecordSchema.parse(
      bookRes.json<{ issue: unknown }>().issue,
    );
    expect(bookIssue.domain).toBe('book');
    expect(bookIssue.mediaId).toBe('calibre-42');
    expect(bookIssue.title).toBe('Dune');
    expect(bookIssue.author).toBe('Frank Herbert');
    expect(bookIssue.issueType).toBe('corrupt_file');
    expect(bookIssue.status).toBe('open');
    expect(bookIssue.adminNote).toBeNull();
    expect(bookIssue.userId).toBe(alice.userId);
    expect(bookIssue.username).toBe('alice');

    const audioRes = await server.inject({
      method: 'POST',
      url: '/api/requests/books/issues',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: {
        domain: 'audiobook',
        title: 'Project Hail Mary',
        issueType: 'missing_chapters',
        message: 'Chapters 12 through 15 are missing from the stream.',
      },
    });

    expect(audioRes.statusCode).toBe(201);
    const audioIssue = LocalMediaIssueRecordSchema.parse(
      audioRes.json<{ issue: unknown }>().issue,
    );
    expect(audioIssue.domain).toBe('audiobook');
    expect(audioIssue.mediaId).toBeNull();
    expect(audioIssue.author).toBeNull();
    expect(audioIssue.issueType).toBe('missing_chapters');
    expect(audioIssue.status).toBe('open');

    const listRes = await server.inject({
      method: 'GET',
      url: '/api/requests/books/issues',
      headers: { cookie: alice.cookieHeader },
    });

    expect(listRes.statusCode).toBe(200);
    const listed = LocalMediaIssuesResponseSchema.parse(listRes.json());
    expect(listed.issues).toHaveLength(2);
    expect(listed.issues.map((i) => i.domain).sort()).toEqual(['audiobook', 'book']);
  });

  it('isolates issues between regular users while allowing admins to see all issues', async () => {
    const { app: server, alice, bob, admin } = await setupApp();

    const alicePost = await server.inject({
      method: 'POST',
      url: '/api/requests/books/issues',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: {
        domain: 'book',
        title: 'Hyperion',
        author: 'Dan Simmons',
        issueType: 'wrong_book',
        message: 'File actually contains Endymion instead of Hyperion.',
      },
    });
    expect(alicePost.statusCode).toBe(201);

    const bobPost = await server.inject({
      method: 'POST',
      url: '/api/requests/books/issues',
      headers: {
        cookie: bob.cookieHeader,
        [CSRF_HEADER_NAME]: bob.csrfToken,
      },
      payload: {
        domain: 'audiobook',
        title: 'The Martian',
        author: 'Andy Weir',
        issueType: 'audio_quality',
        message: 'Heavy crackling around the 2 hour mark.',
      },
    });
    expect(bobPost.statusCode).toBe(201);

    const bobListRes = await server.inject({
      method: 'GET',
      url: '/api/requests/books/issues',
      headers: { cookie: bob.cookieHeader },
    });
    expect(bobListRes.statusCode).toBe(200);
    const bobIssues = LocalMediaIssuesResponseSchema.parse(bobListRes.json()).issues;
    expect(bobIssues).toHaveLength(1);
    expect(bobIssues[0]?.title).toBe('The Martian');
    expect(bobIssues[0]?.username).toBe('bob');

    const adminListRes = await server.inject({
      method: 'GET',
      url: '/api/requests/books/issues',
      headers: { cookie: admin.cookieHeader },
    });
    expect(adminListRes.statusCode).toBe(200);
    const adminIssues = LocalMediaIssuesResponseSchema.parse(adminListRes.json()).issues;
    expect(adminIssues).toHaveLength(2);
    expect(adminIssues.map((i) => i.username).sort()).toEqual(['alice', 'bob']);
  });

  it('enforces admin-only status updates, resolves issues with adminNote, and returns 404 for unknown IDs', async () => {
    const { app: server, alice, admin } = await setupApp();

    const createRes = await server.inject({
      method: 'POST',
      url: '/api/requests/books/issues',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: {
        domain: 'book',
        title: 'Foundation',
        author: 'Isaac Asimov',
        issueType: 'metadata',
        message: 'Cover and publication year are mismatched.',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = LocalMediaIssueRecordSchema.parse(
      createRes.json<{ issue: unknown }>().issue,
    );

    // Non-admin receives 403
    const forbiddenRes = await server.inject({
      method: 'PATCH',
      url: `/api/admin/requests/books/issues/${created.id}`,
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: {
        status: 'resolved',
        adminNote: 'Should not succeed',
      },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    // Admin resolves issue with adminNote
    const resolveRes = await server.inject({
      method: 'PATCH',
      url: `/api/admin/requests/books/issues/${created.id}`,
      headers: {
        cookie: admin.cookieHeader,
        [CSRF_HEADER_NAME]: admin.csrfToken,
      },
      payload: {
        status: 'resolved',
        adminNote: 'Replaced EPUB and refreshed Calibre metadata.',
      },
    });
    expect(resolveRes.statusCode).toBe(200);
    const updated = LocalMediaIssueRecordSchema.parse(
      resolveRes.json<{ issue: unknown }>().issue,
    );
    expect(updated.id).toBe(created.id);
    expect(updated.status).toBe('resolved');
    expect(updated.adminNote).toBe('Replaced EPUB and refreshed Calibre metadata.');

    // Nonexistent ID returns 404
    const notFoundRes = await server.inject({
      method: 'PATCH',
      url: '/api/admin/requests/books/issues/999999',
      headers: {
        cookie: admin.cookieHeader,
        [CSRF_HEADER_NAME]: admin.csrfToken,
      },
      payload: {
        status: 'resolved',
      },
    });
    expect(notFoundRes.statusCode).toBe(404);

    // Invalid ID param returns 400
    const badIdRes = await server.inject({
      method: 'PATCH',
      url: '/api/admin/requests/books/issues/not-a-number',
      headers: {
        cookie: admin.cookieHeader,
        [CSRF_HEADER_NAME]: admin.csrfToken,
      },
      payload: {
        status: 'resolved',
      },
    });
    expect(badIdRes.statusCode).toBe(400);
  });

  it('rejects unauthenticated requests, missing CSRF tokens, and invalid payloads', async () => {
    const { app: server, alice, admin } = await setupApp();

    // Unauthenticated GET
    const unauthGet = await server.inject({
      method: 'GET',
      url: '/api/requests/books/issues',
    });
    expect(unauthGet.statusCode).toBe(401);

    // Missing CSRF on POST returns 403
    const noCsrfPost = await server.inject({
      method: 'POST',
      url: '/api/requests/books/issues',
      headers: { cookie: alice.cookieHeader },
      payload: {
        domain: 'book',
        title: 'Snow Crash',
        issueType: 'other',
        message: 'Testing missing CSRF header.',
      },
    });
    expect(noCsrfPost.statusCode).toBe(403);

    // Missing CSRF on admin PATCH returns 403
    const noCsrfPatch = await server.inject({
      method: 'PATCH',
      url: '/api/admin/requests/books/issues/1',
      headers: { cookie: admin.cookieHeader },
      payload: {
        status: 'resolved',
      },
    });
    expect(noCsrfPatch.statusCode).toBe(403);

    // Invalid payload (message < 3 chars) returns 400
    const badPayload = await server.inject({
      method: 'POST',
      url: '/api/requests/books/issues',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: {
        domain: 'book',
        title: 'Neuromancer',
        issueType: 'corrupt_file',
        message: 'hi',
      },
    });
    expect(badPayload.statusCode).toBe(400);
  });

  it('supports comic, podcast, and music_library_item domains and rejects unknown domains with 400', async () => {
    const { app: server, alice } = await setupApp();

    for (const [domain, mediaId, title, author] of [
      ['comic', 'komga-1', 'Saga Vol. 1', 'Brian K. Vaughan'],
      ['podcast', 'abs-pod-1', 'Darknet Diaries', 'Jack Rhysider'],
      ['music_library_item', 'nd-alb-1', 'Discovery', 'Daft Punk'],
    ] as const) {
      const res = await server.inject({
        method: 'POST',
        url: '/api/requests/books/issues',
        headers: {
          cookie: alice.cookieHeader,
          [CSRF_HEADER_NAME]: alice.csrfToken,
        },
        payload: {
          domain,
          mediaId,
          title,
          author,
          issueType: 'metadata',
          message: `Metadata issue on ${domain}`,
        },
      });
      expect(res.statusCode).toBe(201);
      const record = LocalMediaIssueRecordSchema.parse(res.json<{ issue: unknown }>().issue);
      expect(record.domain).toBe(domain);
      expect(record.mediaId).toBe(mediaId);
      expect(record.title).toBe(title);
      expect(record.author).toBe(author);
    }

    const listRes = await server.inject({
      method: 'GET',
      url: '/api/requests/books/issues',
      headers: { cookie: alice.cookieHeader },
    });
    expect(listRes.statusCode).toBe(200);
    const listed = LocalMediaIssuesResponseSchema.parse(listRes.json());
    expect(listed.issues.map((i) => i.domain).sort()).toEqual([
      'comic',
      'music_library_item',
      'podcast',
    ]);

    const badDomain = await server.inject({
      method: 'POST',
      url: '/api/requests/books/issues',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: {
        domain: 'movie',
        title: 'Unknown',
        issueType: 'other',
        message: 'Should be rejected',
      },
    });
    expect(badDomain.statusCode).toBe(400);
  });

  it('persists same-origin posterUrl on music_library_item issues, rejects external or traversal paths, and derives book covers', async () => {
    const { app: server, alice } = await setupApp();

    const musicRes = await server.inject({
      method: 'POST',
      url: '/api/issues/books',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: {
        target: {
          kind: 'music_library_item',
          id: 'track:navidrome:al1:tr9',
          title: 'Track Nine',
          subtitle: 'Artist · Album',
          posterUrl: '/api/music-library/navidrome/cover/al-1',
        },
        issueType: 'audio_quality',
        message: 'Clicks at 1:20',
      },
    });
    expect(musicRes.statusCode).toBe(201);

    const bookRes = await server.inject({
      method: 'POST',
      url: '/api/issues/books',
      headers: {
        cookie: alice.cookieHeader,
        [CSRF_HEADER_NAME]: alice.csrfToken,
      },
      payload: {
        target: {
          kind: 'book',
          id: '99',
          title: 'Snow Crash',
          subtitle: 'Neal Stephenson',
        },
        issueType: 'metadata',
        message: 'Missing cover',
      },
    });
    expect(bookRes.statusCode).toBe(201);

    const listRes = await server.inject({
      method: 'GET',
      url: '/api/issues',
      headers: { cookie: alice.cookieHeader },
    });
    expect(listRes.statusCode).toBe(200);
    const body = listRes.json<{
      items: Array<{
        title: string;
        subtitle: string | null;
        posterUrl: string | null;
        target: { kind: string; id: string } | null;
      }>;
    }>();
    const musicItem = body.items.find((i) => i.title === 'Track Nine');
    expect(musicItem).toMatchObject({
      subtitle: 'Artist · Album',
      posterUrl: '/api/music-library/navidrome/cover/al-1',
      target: { kind: 'music_library_item', id: 'track:navidrome:al1:tr9' },
    });
    const bookItem = body.items.find((i) => i.title === 'Snow Crash');
    expect(bookItem).toMatchObject({
      posterUrl: '/api/books/99/cover',
      target: { kind: 'book', id: '99' },
    });

    for (const badPoster of [
      'https://evil.example/x.png',
      '/api/../x',
      '/api/%2e%2e/admin',
      '/api/%2E%2E/x',
      '/api/audiobooks/1/download',
      '/api/./x',
    ]) {
      const badRes = await server.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: {
          cookie: alice.cookieHeader,
          [CSRF_HEADER_NAME]: alice.csrfToken,
        },
        payload: {
          target: {
            kind: 'music_library_item',
            id: 'track:navidrome:al1:tr10',
            title: 'Bad Poster',
            posterUrl: badPoster,
          },
          issueType: 'other',
          message: 'Should be rejected',
        },
      });
      expect(badRes.statusCode).toBe(400);
    }

    const storedBad = db!
      .prepare("SELECT COUNT(*) as cnt FROM media_issues WHERE title = 'Bad Poster'")
      .get() as { cnt: number };
    expect(storedBad.cnt).toBe(0);
  });

  it('accepts every allowed cover route as posterUrl and never derives a cover for request-sourced book ids', async () => {
    const { app: server, alice } = await setupApp();
    const validPosters = [
      '/api/music-library/navidrome/cover/al-1',
      '/api/books/12/cover?size=thumb',
      '/api/comics/3/abc/cover',
      '/api/requests/books/cover?path=%2Fcovers%2Fx.jpg',
    ];
    for (const [i, posterUrl] of validPosters.entries()) {
      const res = await server.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: { cookie: alice.cookieHeader, [CSRF_HEADER_NAME]: alice.csrfToken },
        payload: {
          target: { kind: 'music_library_item', id: `track:navidrome:al1:ok${i}`, title: `Ok Poster ${i}`, posterUrl },
          issueType: 'other',
          message: 'Should be accepted',
        },
      });
      expect(res.statusCode).toBe(201);
    }

    const requestBook = await server.inject({
      method: 'POST',
      url: '/api/issues/books',
      headers: { cookie: alice.cookieHeader, [CSRF_HEADER_NAME]: alice.csrfToken },
      payload: {
        target: { kind: 'book', id: 'request:OL1W', title: 'Requested Book' },
        issueType: 'other',
        message: 'Request-sourced',
      },
    });
    expect(requestBook.statusCode).toBe(201);
    const listRes = await server.inject({
      method: 'GET',
      url: '/api/issues',
      headers: { cookie: alice.cookieHeader },
    });
    const items = listRes.json<{ items: Array<{ title: string; posterUrl: string | null }> }>().items;
    expect(items.find((i) => i.title === 'Requested Book')?.posterUrl).toBeNull();
  });
});
