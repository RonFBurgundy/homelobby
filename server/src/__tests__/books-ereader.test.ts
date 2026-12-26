import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  BookActivityResponseSchema,
  EreaderSettingsResponseSchema,
  SendBookToEreaderResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createCalibreWebClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { buildMimeBookMessage, type SmtpMailer } from '../services/smtpClient.js';

describe('buildMimeBookMessage', () => {
  it('builds a valid multipart/mixed MIME message with base64 attachment', () => {
    const bookBytes = Buffer.from('EPUB-BINARY-CONTENT', 'utf8');
    const mime = buildMimeBookMessage('homelobby@example.com', {
      to: 'alice@kindle.com',
      subject: 'Send to e-Reader: Dune\r\nBcc: evil@example.com',
      text: 'Enjoy your book.',
      filename: 'Dune\r\n"bad".epub',
      contentType: 'application/epub+zip',
      buffer: bookBytes,
    });

    expect(mime).toContain('From: <homelobby@example.com>\r\n');
    expect(mime).toContain('To: <alice@kindle.com>\r\n');
    expect(mime).toContain('Subject: Send to e-Reader: Dune Bcc: evil@example.com\r\n');
    expect(mime).toContain('MIME-Version: 1.0\r\n');
    expect(mime).toContain('Content-Type: multipart/mixed; boundary="');
    expect(mime).toContain('Content-Type: application/epub+zip; name="Dune_bad_.epub"\r\n');
    expect(mime).toContain('Content-Disposition: attachment; filename="Dune_bad_.epub"\r\n');
    expect(mime).toContain('Content-Transfer-Encoding: base64\r\n');
    expect(mime).toContain(bookBytes.toString('base64'));
  });

  it('rejects CRLF header injection or whitespace in from or to addresses', () => {
    const baseMsg = {
      to: 'alice@kindle.com',
      subject: 'Test',
      text: 'Body',
      filename: 'book.epub',
      contentType: 'application/epub+zip',
      buffer: Buffer.from('abc'),
    };

    expect(() =>
      buildMimeBookMessage('sender@example.com\r\nBcc: attacker@evil.com', baseMsg),
    ).toThrow(/Invalid from email address/);

    expect(() =>
      buildMimeBookMessage('sender@example.com', {
        ...baseMsg,
        to: 'alice@kindle.com\nBcc: attacker@evil.com',
      }),
    ).toThrow(/Invalid to email address/);

    expect(() =>
      buildMimeBookMessage('sender@example.com', {
        ...baseMsg,
        to: 'alice @kindle.com',
      }),
    ).toThrow(/Invalid to email address/);
  });

  it('rejects attachments larger than 50 MB', () => {
    const oversized = Buffer.alloc(50 * 1024 * 1024 + 1);
    expect(() =>
      buildMimeBookMessage('sender@example.com', {
        to: 'alice@kindle.com',
        subject: 'Huge Book',
        text: 'Too big',
        filename: 'huge.pdf',
        contentType: 'application/pdf',
        buffer: oversized,
      }),
    ).toThrow(/50 MB/);
  });
});

describe('e-reader devices and /api/books/:id/send', () => {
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

  async function setupApp(options?: {
    smtpConfigured?: boolean;
    fetchImpl?: typeof fetch;
  }): Promise<{
    app: FastifyInstance;
    alice: { cookie: string; csrf: string };
    bob: { cookie: string; csrf: string };
    sendMock: ReturnType<typeof vi.fn<SmtpMailer['sendBookAttachment']>>;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      CALIBRE_WEB_URL: 'http://192.168.1.10:8083',
    });

    db = openDatabase(':memory:');
    const aliceUser = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const bobUser = upsertUser(db, {
      plexUserId: 'plex-bob',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });

    const aliceSession = createSession(db, { userId: aliceUser.id, ttlDays: 7 }, config.sessionSecret);
    const bobSession = createSession(db, { userId: bobUser.id, ttlDays: 7 }, config.sessionSecret);

    const sendMock = vi.fn<SmtpMailer['sendBookAttachment']>().mockResolvedValue(undefined);
    const smtpMailer: SmtpMailer = {
      isConfigured: options?.smtpConfigured ?? true,
      sendBookAttachment: sendMock,
      sendText: vi.fn<SmtpMailer['sendText']>().mockResolvedValue(undefined),
    };

    const calibreWeb = createCalibreWebClient({
      config,
      fetchImpl: options?.fetchImpl,
    });

    app = await buildApp({
      config,
      db,
      calibreWeb,
      smtpMailer,
      logger: false,
    });

    return {
      app,
      alice: {
        cookie: `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}`,
        csrf: aliceSession.csrfToken,
      },
      bob: {
        cookie: `${SESSION_COOKIE_NAME}=${bobSession.rawToken}`,
        csrf: bobSession.csrfToken,
      },
      sendMock,
    };
  }

  it('supports e-reader CRUD with strict per-user isolation', async () => {
    const { app: server, alice, bob } = await setupApp({ smtpConfigured: true });

    const unauthRes = await server.inject({ method: 'GET', url: '/api/books/ereaders' });
    expect(unauthRes.statusCode).toBe(401);

    const createNoCsrf = await server.inject({
      method: 'POST',
      url: '/api/books/ereaders',
      headers: { cookie: alice.cookie },
      payload: { label: 'Alice Kindle', email: 'alice@kindle.com' },
    });
    expect(createNoCsrf.statusCode).toBe(403);

    const createAlice1 = await server.inject({
      method: 'POST',
      url: '/api/books/ereaders',
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
      payload: { label: 'Alice Kindle', email: 'alice@kindle.com' },
    });
    expect(createAlice1.statusCode).toBe(201);
    const aliceDevice1 = (createAlice1.json() as { device: { id: number; isDefault: boolean } }).device;
    expect(aliceDevice1.isDefault).toBe(true);

    const createAlice2 = await server.inject({
      method: 'POST',
      url: '/api/books/ereaders',
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
      payload: { label: 'Alice Kobo', email: 'alice@kobo.com', isDefault: true },
    });
    expect(createAlice2.statusCode).toBe(201);
    const aliceDevice2 = (createAlice2.json() as { device: { id: number; isDefault: boolean } }).device;
    expect(aliceDevice2.isDefault).toBe(true);

    const aliceListRes = await server.inject({
      method: 'GET',
      url: '/api/books/ereaders',
      headers: { cookie: alice.cookie },
    });
    expect(aliceListRes.statusCode).toBe(200);
    const aliceList = EreaderSettingsResponseSchema.parse(aliceListRes.json());
    expect(aliceList.smtpConfigured).toBe(true);
    expect(aliceList.devices).toHaveLength(2);
    expect(aliceList.devices[0]?.id).toBe(aliceDevice2.id);
    expect(aliceList.devices[0]?.isDefault).toBe(true);
    expect(aliceList.devices[1]?.isDefault).toBe(false);

    // Bob cannot see or delete Alice's devices
    const bobListRes = await server.inject({
      method: 'GET',
      url: '/api/books/ereaders',
      headers: { cookie: bob.cookie },
    });
    expect(bobListRes.statusCode).toBe(200);
    expect(EreaderSettingsResponseSchema.parse(bobListRes.json()).devices).toEqual([]);

    const bobDeleteAlice = await server.inject({
      method: 'DELETE',
      url: `/api/books/ereaders/${aliceDevice1.id}`,
      headers: { cookie: bob.cookie, [CSRF_HEADER_NAME]: bob.csrf },
    });
    expect(bobDeleteAlice.statusCode).toBe(404);

    // Alice can delete her own device
    const aliceDelete = await server.inject({
      method: 'DELETE',
      url: `/api/books/ereaders/${aliceDevice1.id}`,
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
    });
    expect(aliceDelete.statusCode).toBe(200);
    expect(aliceDelete.json()).toEqual({ ok: true });
  });

  it('supports PUT /api/books/ereaders/:id with owner check, validation, CSRF, and default switching', async () => {
    const { app: server, alice, bob } = await setupApp({ smtpConfigured: true });

    const create1 = await server.inject({
      method: 'POST',
      url: '/api/books/ereaders',
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
      payload: { label: 'Kindle 1', email: 'k1@kindle.com', isDefault: true },
    });
    const d1 = (create1.json() as { device: { id: number } }).device;

    const create2 = await server.inject({
      method: 'POST',
      url: '/api/books/ereaders',
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
      payload: { label: 'Kobo 2', email: 'k2@kobo.com', isDefault: false },
    });
    const d2 = (create2.json() as { device: { id: number } }).device;

    // CSRF 403
    const noCsrf = await server.inject({
      method: 'PUT',
      url: `/api/books/ereaders/${d2.id}`,
      headers: { cookie: alice.cookie },
      payload: { label: 'Kobo Updated' },
    });
    expect(noCsrf.statusCode).toBe(403);

    // Other user 404
    const bobEdit = await server.inject({
      method: 'PUT',
      url: `/api/books/ereaders/${d1.id}`,
      headers: { cookie: bob.cookie, [CSRF_HEADER_NAME]: bob.csrf },
      payload: { label: 'Hijacked' },
    });
    expect(bobEdit.statusCode).toBe(404);

    // Invalid email 400
    const badEmail = await server.inject({
      method: 'PUT',
      url: `/api/books/ereaders/${d1.id}`,
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
      payload: { email: 'not-an-email' },
    });
    expect(badEmail.statusCode).toBe(400);

    // Owner edit + default switching in one transaction
    const updateRes = await server.inject({
      method: 'PUT',
      url: `/api/books/ereaders/${d2.id}`,
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
      payload: { label: 'Kobo Libra', email: 'libra@kobo.com', isDefault: true },
    });
    expect(updateRes.statusCode).toBe(200);
    const updatedPayload = EreaderSettingsResponseSchema.parse(updateRes.json());
    expect(updatedPayload.smtpConfigured).toBe(true);
    expect(updatedPayload.devices).toHaveLength(2);
    const updatedD2 = updatedPayload.devices.find((d) => d.id === d2.id);
    const updatedD1 = updatedPayload.devices.find((d) => d.id === d1.id);
    expect(updatedD2).toMatchObject({
      label: 'Kobo Libra',
      email: 'libra@kobo.com',
      isDefault: true,
    });
    expect(updatedD1?.isDefault).toBe(false);
  });

  it('enforces CSRF, 503 when SMTP unconfigured, 400 when no device, and sends book via SMTP on 200', async () => {
    const bookBuffer = Buffer.from('FAKE-EPUB-BYTES', 'utf8');
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(bookBuffer, {
        status: 200,
        headers: {
          'content-type': 'application/epub+zip',
          'content-disposition': 'attachment; filename="dune.epub"',
        },
      }),
    );

    // 1. Unconfigured SMTP -> 503
    const unconfigured = await setupApp({ smtpConfigured: false, fetchImpl: mockFetch });
    const res503 = await unconfigured.app.inject({
      method: 'POST',
      url: '/api/books/42/send',
      headers: {
        cookie: unconfigured.alice.cookie,
        [CSRF_HEADER_NAME]: unconfigured.alice.csrf,
      },
      payload: { format: 'epub', title: 'Dune', authors: ['Frank Herbert'] },
    });
    expect(res503.statusCode).toBe(503);
    await unconfigured.app.close();
    app = undefined;
    db?.close();
    db = undefined;

    // 2. Configured SMTP
    const { app: server, alice, bob, sendMock } = await setupApp({
      smtpConfigured: true,
      fetchImpl: mockFetch,
    });

    // Missing CSRF -> 403
    const res403 = await server.inject({
      method: 'POST',
      url: '/api/books/42/send',
      headers: { cookie: alice.cookie },
      payload: { format: 'epub' },
    });
    expect(res403.statusCode).toBe(403);

    // No device saved -> 400
    const res400 = await server.inject({
      method: 'POST',
      url: '/api/books/42/send',
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
      payload: { format: 'epub' },
    });
    expect(res400.statusCode).toBe(400);

    // Save device for Alice
    const createRes = await server.inject({
      method: 'POST',
      url: '/api/books/ereaders',
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
      payload: { label: 'Paperwhite', email: 'alice.pw@kindle.com' },
    });
    expect(createRes.statusCode).toBe(201);
    const aliceDeviceId = (createRes.json() as { device: { id: number } }).device.id;

    // Bob cannot send to Alice's deviceId -> 404
    const bobSendAliceDevice = await server.inject({
      method: 'POST',
      url: '/api/books/42/send',
      headers: { cookie: bob.cookie, [CSRF_HEADER_NAME]: bob.csrf },
      payload: { format: 'epub', deviceId: aliceDeviceId },
    });
    expect(bobSendAliceDevice.statusCode).toBe(404);

    // Alice sends book -> 200
    const sendRes = await server.inject({
      method: 'POST',
      url: '/api/books/42/send',
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
      payload: {
        format: 'epub',
        title: 'Dune',
        authors: ['Frank Herbert'],
      },
    });
    expect(sendRes.statusCode).toBe(200);
    const parsedSend = SendBookToEreaderResponseSchema.parse(sendRes.json());
    expect(parsedSend).toEqual({
      ok: true,
      sentTo: 'alice.pw@kindle.com',
      deviceLabel: 'Paperwhite',
      format: 'epub',
    });

    expect(sendMock).toHaveBeenCalledTimes(1);
    const sentArg = sendMock.mock.calls[0]?.[0];
    expect(sentArg?.to).toBe('alice.pw@kindle.com');
    expect(sentArg?.filename).toBe('dune.epub');
    expect(sentArg?.contentType).toBe('application/epub+zip');
    expect(sentArg?.buffer.equals(bookBuffer)).toBe(true);
    // Mail content comes from the server's download, not the client-supplied title/authors.
    expect(sentArg?.subject).toBe('Send to e-Reader: dune');
    expect(sentArg?.text).toContain('"dune"');
    expect(sentArg?.text).not.toContain('Frank Herbert');

    // A hostile client title never reaches the mail.
    const spamRes = await server.inject({
      method: 'POST',
      url: '/api/books/42/send',
      headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
      payload: { format: 'epub', title: 'Buy cheap pills at spam.example', authors: ['spam.example'] },
    });
    expect(spamRes.statusCode).toBe(200);
    const spamArg = sendMock.mock.calls[1]?.[0];
    expect(`${spamArg?.subject}\n${spamArg?.text}`).not.toContain('spam.example');

    // Download history recorded
    const activityRes = await server.inject({
      method: 'GET',
      url: '/api/books/activity',
      headers: { cookie: alice.cookie },
    });
    expect(activityRes.statusCode).toBe(200);
    const activity = BookActivityResponseSchema.parse(activityRes.json());
    expect(activity.downloads).toHaveLength(2);
    expect(activity.downloads.find((d) => d.title === 'Dune')).toMatchObject({
      bookId: 42,
      title: 'Dune',
      authors: ['Frank Herbert'],
      format: 'epub',
    });
  });
});
