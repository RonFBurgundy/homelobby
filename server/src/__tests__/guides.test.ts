import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { GuidesConfigResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { extractSenderAddress } from '../routes/guides.js';
import type { SmtpMailer } from '../services/smtpClient.js';

describe('GET /api/guides/config', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db = undefined;
  });

  async function setup(
    smtpFrom: string,
    configured: boolean,
  ): Promise<{ app: FastifyInstance; cookie: string }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SMTP_FROM: smtpFrom,
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const smtpMailer: SmtpMailer = {
      isConfigured: configured,
      sendBookAttachment: async () => undefined,
      sendText: async () => undefined,
    };
    app = await buildApp({ config, db, smtpMailer, logger: false });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('requires a session', async () => {
    const { app: server } = await setup('books@example.com', true);
    const res = await server.inject({ method: 'GET', url: '/api/guides/config' });
    expect(res.statusCode).toBe(401);
  });

  it('extracts the bare address from a display-name sender', async () => {
    const { app: server, cookie } = await setup('Home Lobby <books@example.com>', true);
    const res = await server.inject({
      method: 'GET',
      url: '/api/guides/config',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(GuidesConfigResponseSchema.parse(res.json())).toEqual({
      senderEmail: 'books@example.com',
      ereaderSendingEnabled: true,
      maxAttachmentMb: 50,
    });
  });

  it('returns null sender and disabled sending when SMTP is not configured', async () => {
    const { app: server, cookie } = await setup('', false);
    const res = await server.inject({
      method: 'GET',
      url: '/api/guides/config',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = GuidesConfigResponseSchema.parse(res.json());
    expect(body.senderEmail).toBeNull();
    expect(body.ereaderSendingEnabled).toBe(false);
  });

  it('extractSenderAddress handles bare and bracketed forms', () => {
    expect(extractSenderAddress('  a@b.co ')).toBe('a@b.co');
    expect(extractSenderAddress('Name <a@b.co>')).toBe('a@b.co');
    expect(extractSenderAddress('   ')).toBeNull();
  });
});
