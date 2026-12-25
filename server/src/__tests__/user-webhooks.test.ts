import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, updateUserPreferences, upsertUser, getUserPreferences } from '../db/index.js';
import {
  PublicAddressError,
  WebhookSendError,
  createHttpsTransport,
  createPinnedLookup,
  isPublicIp,
  postToPublicUrl,
  resolvePublicAddress,
  validatePublicWebhookUrl,
  type LookupAllFn,
  type WebhookRequest,
  type WebhookTransport,
} from '../security/publicUrl.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createNotificationService,
  createWebhookChannel,
  createWebhookService,
  formatWebhookRequest,
  listNotifications,
  maskWebhookTarget,
  WEBHOOK_DISABLE_AFTER_FAILURES,
  type NotificationLogger,
  type WebhookPayload,
} from '../services/notifications/index.js';
import { createDefaultNotificationSourceRegistry } from '../integrations/index.js';
import { createTestShared } from './helpers/capabilityShared.js';

const ALLOWED = ['discord.com', 'discordapp.com', 'ntfy.sh', 'hooks.slack.com'];
const SECRET = 'SUPERSECRETTOKEN1234abcd';
const DISCORD_URL = `https://discord.com/api/webhooks/123456/${SECRET}`;

const publicLookup: LookupAllFn = async () => [{ address: '162.159.135.232', family: 4 }];

function okTransport(): Mock<WebhookTransport> {
  return vi.fn<WebhookTransport>(async () => ({ status: 204 }));
}

describe('validatePublicWebhookUrl', () => {
  const check = (url: string) => validatePublicWebhookUrl(url, ALLOWED);

  it('accepts an allowlisted https host and its subdomains', () => {
    expect(check(DISCORD_URL).ok).toBe(true);
    expect(check('https://ptb.discord.com/api/webhooks/1/x').ok).toBe(true);
    expect(check('https://ntfy.sh/mytopic').ok).toBe(true);
    expect(check('https://DISCORD.com./api/webhooks/1/x').ok).toBe(true);
    expect(check('https://discord.com:443/api/webhooks/1/x').ok).toBe(true);
  });

  it.each([
    ['http scheme', 'http://discord.com/api/webhooks/1/x'],
    ['not a url', 'discord.com/hook'],
    ['file scheme', 'file:///etc/passwd'],
    ['credentials', 'https://user:pw@discord.com/api/webhooks/1/x'],
    ['username only', 'https://user@discord.com/x'],
    ['custom port', 'https://discord.com:8443/x'],
    ['IPv4 literal', 'https://162.159.135.232/x'],
    ['IPv4 literal in allowlisted-looking form', 'https://127.0.0.1/x'],
    ['decimal IPv4', 'https://2130706433/x'],
    ['hex IPv4', 'https://0x7f.1/x'],
    ['IPv6 literal', 'https://[::1]/x'],
    ['mapped IPv6 literal', 'https://[::ffff:10.0.0.1]/x'],
    ['not allowlisted', 'https://example.com/x'],
    ['lookalike suffix', 'https://evildiscord.com/x'],
    ['allowlisted host as a subdomain of attacker', 'https://discord.com.evil.test/x'],
    ['LAN name', 'https://router.local/x'],
  ])('rejects %s', (_name, url) => {
    const res = check(url);
    expect(res.ok).toBe(false);
    expect(res.reason).toBeTruthy();
    expect(res.reason).not.toContain(SECRET);
  });

  it('normalises a trailing dot out of the stored/sent hostname', () => {
    const res = check('https://DISCORD.com./api/webhooks/1/x');
    expect(res.url?.hostname).toBe('discord.com');
    expect(res.url?.href).toBe('https://discord.com/api/webhooks/1/x');
  });

  it('ignores IP literals in the allowlist', () => {
    expect(validatePublicWebhookUrl('https://10.0.0.1/x', ['10.0.0.1']).ok).toBe(false);
  });
});

describe('isPublicIp and resolvePublicAddress', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '127.0.0.1',
    '100.64.0.1',
    '100.127.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '192.0.2.1',
    '198.18.0.1',
    '224.0.0.1',
    '239.255.255.250',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '::ffff:10.0.0.1',
    '::ffff:127.0.0.1',
    '::ffff:a00:1',
    '::ffff:169.254.169.254',
    '64:ff9b::a00:1',
    '2002:a00:1::1',
    '2001:db8::1',
    'fd00:ec2::254',
    'not-an-ip',
  ])('treats %s as non-public', (ip) => {
    expect(isPublicIp(ip)).toBe(false);
  });

  it.each(['1.1.1.1', '8.8.8.8', '162.159.135.232', '172.15.0.1', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])(
    'treats %s as public',
    (ip) => {
      expect(isPublicIp(ip)).toBe(true);
    },
  );

  it('rejects a mixed public + private answer', async () => {
    const lookup: LookupAllFn = async () => [
      { address: '162.159.135.232', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ];
    await expect(resolvePublicAddress('discord.com', lookup)).rejects.toMatchObject({
      name: 'PublicAddressError',
      code: 'non_public',
    });
  });

  it('rejects a private IPv6 answer and resolver failures', async () => {
    await expect(
      resolvePublicAddress('discord.com', async () => [{ address: '::ffff:192.168.0.9', family: 6 }]),
    ).rejects.toBeInstanceOf(PublicAddressError);
    await expect(
      resolvePublicAddress('discord.com', async () => {
        throw new Error('ENOTFOUND discord.com');
      }),
    ).rejects.toMatchObject({ code: 'unresolvable' });
    await expect(resolvePublicAddress('discord.com', async () => [])).rejects.toMatchObject({
      code: 'unresolvable',
    });
  });

  it('returns the first vetted address with its family', async () => {
    const res = await resolvePublicAddress('x.test', async () => [
      { address: '2606:4700::1111', family: 6 },
      { address: '1.1.1.1', family: 4 },
    ]);
    expect(res).toEqual({ address: '2606:4700::1111', family: 6 });
  });
});

describe('postToPublicUrl (pinning, redirects, limits)', () => {
  const request = { headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' };

  it('connects to the vetted address and resolves DNS exactly once (no rebinding window)', async () => {
    const lookup = vi.fn<LookupAllFn>(publicLookup);
    const transport = okTransport();
    await postToPublicUrl(DISCORD_URL, request, { allowedHosts: ALLOWED, lookup, transport });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
    const [req, pinned] = transport.mock.calls[0] as [WebhookRequest, { address: string; family: number }];
    expect(pinned).toEqual({ address: '162.159.135.232', family: 4 });
    expect(req.url.hostname).toBe('discord.com');
  });

  it('refuses to send when DNS answers with a private address', async () => {
    const transport = okTransport();
    const lookup: LookupAllFn = async () => [{ address: '192.168.1.10', family: 4 }];
    await expect(
      postToPublicUrl(DISCORD_URL, request, { allowedHosts: ALLOWED, lookup, transport }),
    ).rejects.toMatchObject({ status: 'blocked' });
    expect(transport).not.toHaveBeenCalled();
  });

  it('refuses non-allowlisted hosts before any DNS query', async () => {
    const lookup = vi.fn(publicLookup);
    await expect(
      postToPublicUrl('https://internal.example/x', request, {
        allowedHosts: ALLOWED,
        lookup,
        transport: okTransport(),
      }),
    ).rejects.toMatchObject({ status: 'blocked' });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('treats redirects as failures', async () => {
    const transport: WebhookTransport = async () => ({ status: 302 });
    await expect(
      postToPublicUrl(DISCORD_URL, request, { allowedHosts: ALLOWED, lookup: publicLookup, transport }),
    ).rejects.toMatchObject({ status: 'http_302' });
  });

  it('maps HTTP errors, timeouts and network errors to URL-free statuses', async () => {
    const run = (transport: WebhookTransport) =>
      postToPublicUrl(DISCORD_URL, request, { allowedHosts: ALLOWED, lookup: publicLookup, transport }).catch(
        (e: unknown) => e as WebhookSendError,
      );
    expect(await run(async () => ({ status: 404 }))).toMatchObject({ status: 'http_404' });
    expect(
      await run(async () => {
        throw new Error('timeout');
      }),
    ).toMatchObject({ status: 'timeout' });
    const boom = await run(async () => {
      throw new Error(`connect ECONNREFUSED ${DISCORD_URL}`);
    });
    expect(boom).toMatchObject({ status: 'network_error' });
    expect((boom as Error).message).not.toContain(SECRET);
  });

  it('rejects request bodies over 8 KB', async () => {
    const transport = okTransport();
    await expect(
      postToPublicUrl(
        DISCORD_URL,
        { headers: {}, body: 'x'.repeat(8 * 1024 + 1) },
        { allowedHosts: ALLOWED, lookup: publicLookup, transport },
      ),
    ).rejects.toMatchObject({ status: 'payload_too_large' });
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('pinned HTTPS transport', () => {
  it('pins the socket lookup to the vetted IP while keeping hostname for SNI/Host', async () => {
    const captured: Record<string, unknown>[] = [];
    const fakeRequest = ((opts: Record<string, unknown>, cb: (res: { statusCode: number; resume(): void; on(): void }) => void) => {
      captured.push(opts);
      return {
        on: vi.fn(),
        destroy: vi.fn(),
        end: () => cb({ statusCode: 204, resume: () => undefined, on: () => undefined }),
      };
    }) as unknown as Parameters<typeof createHttpsTransport>[0];
    const transport = createHttpsTransport(fakeRequest);
    const res = await transport(
      { url: new URL(DISCORD_URL), headers: { 'Content-Type': 'application/json' }, body: '{}' },
      { address: '162.159.135.232', family: 4 },
    );
    expect(res.status).toBe(204);
    const opts = captured[0] as Record<string, unknown> & {
      lookup: (h: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) => void;
    };
    expect(opts['hostname']).toBe('discord.com');
    expect(opts['servername']).toBe('discord.com');
    expect(opts['port']).toBe(443);
    expect(opts['timeout']).toBe(5000);
    expect(opts['rejectUnauthorized']).toBe(true);
    expect(opts['agent']).toBe(false);
    // Even if the socket layer asks to resolve "discord.com" again, it gets the pinned IP.
    const single = vi.fn();
    opts.lookup('discord.com', {}, single);
    expect(single).toHaveBeenCalledWith(null, '162.159.135.232', 4);
    const all = vi.fn();
    opts.lookup('evil.test', { all: true }, all);
    expect(all).toHaveBeenCalledWith(null, [{ address: '162.159.135.232', family: 4 }]);
  });

  type FakeRes = { statusCode: number; resume: Mock; destroy: Mock; on: Mock };
  function trickleRequest(onResponse: 'never' | 'status') {
    const handlers: Record<string, (err?: Error) => void> = {};
    const res: FakeRes = { statusCode: 204, resume: vi.fn(), destroy: vi.fn(), on: vi.fn() };
    const req = {
      on: (event: string, fn: (err?: Error) => void) => {
        handlers[event] = fn;
      },
      destroy: vi.fn((err?: Error) => handlers['error']?.(err)),
      end: vi.fn(),
    };
    let respond: (() => void) | undefined;
    const impl = ((_opts: unknown, cb: (r: FakeRes) => void) => {
      respond = () => cb(res);
      if (onResponse === 'status') queueMicrotask(() => respond?.());
      return req;
    }) as unknown as Parameters<typeof createHttpsTransport>[0];
    return { impl, req, res };
  }

  it('enforces an absolute 5 s deadline even when the peer trickles (idle timeout never fires)', async () => {
    vi.useFakeTimers();
    try {
      const { impl, req } = trickleRequest('never');
      const transport = createHttpsTransport(impl);
      const outcome = transport(
        { url: new URL(DISCORD_URL), headers: {}, body: '{}' },
        { address: '162.159.135.232', family: 4 },
      ).then(
        () => 'resolved',
        (err: Error) => err.message,
      );
      await vi.advanceTimersByTimeAsync(4_900);
      expect(req.destroy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(req.destroy).toHaveBeenCalled();
      expect(await outcome).toBe('timeout');
    } finally {
      vi.useRealTimers();
    }
  });

  it('destroys the response and clears the deadline once the status is read', async () => {
    vi.useFakeTimers();
    try {
      const { impl, req, res } = trickleRequest('status');
      const transport = createHttpsTransport(impl);
      const result = await transport(
        { url: new URL(DISCORD_URL), headers: {}, body: '{}' },
        { address: '162.159.135.232', family: 4 },
      );
      expect(result.status).toBe(204);
      expect(res.destroy).toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(req.destroy).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('createPinnedLookup supports IPv6', () => {
    const cb = vi.fn();
    createPinnedLookup({ address: '2606:4700::1111', family: 6 })('x', {}, cb);
    expect(cb).toHaveBeenCalledWith(null, '2606:4700::1111', 6);
  });
});

describe('additional reserved ranges', () => {
  it.each(['192.88.99.1', '192.88.99.254', '2001:2::1', '2001:2:0:ffff::1', '2001:10::1', '2001:1f:ffff::1', '3fff::1', '3fff:fff:ffff::1'])(
    'is not public: %s',
    (ip) => {
      expect(isPublicIp(ip)).toBe(false);
    },
  );
  it.each(['192.88.98.1', '192.88.100.1', '2001:3::1', '2001:20::1', '3ffe::1', '3fff:1000::1'])(
    'stays public: %s',
    (ip) => {
      expect(isPublicIp(ip)).toBe(true);
    },
  );
});

describe('formats and masking', () => {
  const payload: WebhookPayload = {
    source: 'books',
    kind: 'available',
    title: 'Dune is ready',
    body: 'Your ebook is now available.',
    link: 'https://home.example.com/#/books',
    createdAt: '2026-12-17T10:00:00.000Z',
  };

  it('discord', () => {
    const out = formatWebhookRequest('discord', payload);
    expect(out.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(out.body)).toEqual({
      content: 'Dune is ready',
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: 'Dune is ready',
          description: 'Your ebook is now available.',
          url: 'https://home.example.com/#/books',
        },
      ],
    });
    const noLink = JSON.parse(formatWebhookRequest('discord', { ...payload, link: null }).body);
    expect(noLink.embeds[0]).not.toHaveProperty('url');
  });

  it('slack', () => {
    const text = (JSON.parse(formatWebhookRequest('slack', payload).body) as { text: string }).text;
    expect(text).toContain('Dune is ready');
    expect(text).toContain('<https://home.example.com/#/books>');
  });

  it('ntfy sends a plain body with Title and Click headers, sanitised', () => {
    const out = formatWebhookRequest('ntfy', { ...payload, title: 'Caf\u00e9\r\nX-Evil: 1' });
    expect(out.body).toBe('Your ebook is now available.');
    expect(out.headers['Title']).not.toMatch(/[\r\n]/);
    expect(out.headers['Click']).toBe('https://home.example.com/#/books');
    expect(formatWebhookRequest('ntfy', { ...payload, link: null }).headers).not.toHaveProperty('Click');
  });

  it('json', () => {
    expect(JSON.parse(formatWebhookRequest('json', payload).body)).toEqual({
      source: 'books',
      kind: 'available',
      title: 'Dune is ready',
      body: 'Your ebook is now available.',
      link: 'https://home.example.com/#/books',
      createdAt: '2026-12-17T10:00:00.000Z',
    });
  });

  it('keeps even a huge notification under the 8 KB limit', () => {
    const big = { ...payload, title: 'T'.repeat(5000), body: 'B'.repeat(20000), link: 'https://x.test/' + 'l'.repeat(5000) };
    for (const f of ['discord', 'slack', 'ntfy', 'json'] as const) {
      expect(Buffer.byteLength(formatWebhookRequest(f, big).body)).toBeLessThan(8 * 1024);
    }
  });

  it('does not reveal a suffix when the hidden part is short', () => {
    expect(maskWebhookTarget('https://ntfy.sh/abc')).toBe('ntfy.sh/\u2026');
    expect(maskWebhookTarget('https://ntfy.sh/abcdefghijkl')).toBe('ntfy.sh/\u2026');
    expect(maskWebhookTarget('https://discord.com/api/webhooks/12/abcd')).toBe('discord.com/api/webhooks/\u2026');
    expect(maskWebhookTarget('https://ntfy.sh/abcdefghijklm')).toBe('ntfy.sh/\u2026jklm');
  });

  it('masks the secret part of the URL', () => {
    const masked = maskWebhookTarget(DISCORD_URL);
    expect(masked).toBe('discord.com/api/webhooks/\u2026abcd');
    expect(masked).not.toContain(SECRET);
    expect(maskWebhookTarget('https://ntfy.sh/my-private-topic-9f3a')).toBe('ntfy.sh/\u20269f3a');
    expect(maskWebhookTarget('https://hooks.slack.com/services/T000/B000/XXXXsecret')).not.toContain('secret'.repeat(1) + 'x');
    expect(maskWebhookTarget('https://hooks.slack.com/services/T000/B000/XXXXsecret')).toBe(
      'hooks.slack.com/services/\u2026cret',
    );
  });
});

const TEST_SESSION_SECRET = 'test-webhook-session-secret-0123456789';

const silentLogger = () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
});

function newUser(db: Database.Database, n: number): AuthUser {
  return upsertUser(db, {
    plexUserId: `7${n}00`,
    username: `hookuser${n}`,
    email: `h${n}@example.com`,
    thumb: null,
    role: 'user',
  });
}

describe('webhook service and channel', () => {
  function setup(transport: WebhookTransport, logger: NotificationLogger = silentLogger()) {
    const db = openDatabase(':memory:');
    const alice = newUser(db, 1);
    const sources = createDefaultNotificationSourceRegistry(createTestShared());
    const webhooks = createWebhookService({
      db,
      enabled: true,
      allowedHosts: ALLOWED,
      sessionSecret: TEST_SESSION_SECRET,
      logger,
      lookup: publicLookup,
      transport,
    });
    const notifications = createNotificationService({
      db,
      sources,
      channels: [createWebhookChannel({ service: webhooks, appOrigin: 'https://home.example.com' })],
      prefs: (id) => getUserPreferences(db, id),
      logger,
    });
    return { db, alice, webhooks, notifications };
  }

  const addHook = (s: ReturnType<typeof setup>, format: 'discord' | 'json' = 'discord') =>
    s.webhooks.create(s.alice.id, { label: 'Mine', format, url: DISCORD_URL });

  it('delivers only when the per-source preference is on', async () => {
    const transport = okTransport();
    const s = setup(transport);
    await addHook(s);
    await s.notifications.notify(s.alice.id, { source: 'books', kind: 'a', title: 'T', body: 'B', link: '#/books' });
    expect(transport).not.toHaveBeenCalled();
    updateUserPreferences(s.db, s.alice.id, { notificationWebhook: { books: true } });
    await s.notifications.notify(s.alice.id, { source: 'books', kind: 'a', title: 'T2', body: 'B', link: '#/books' });
    expect(transport).toHaveBeenCalledTimes(1);
    const sent = JSON.parse((transport.mock.calls[0] as unknown as [WebhookRequest])[0].body) as {
      embeds: { url: string }[];
    };
    expect(sent.embeds[0]?.url).toBe('https://home.example.com/#/books');
    // other source stays off
    await s.notifications.notify(s.alice.id, { source: 'seerr', kind: 'a', title: 'T3', body: 'B' });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a webhook even if the preference is on', async () => {
    const transport = okTransport();
    const s = setup(transport);
    updateUserPreferences(s.db, s.alice.id, { notificationWebhook: { books: true } });
    await s.notifications.notify(s.alice.id, { source: 'books', kind: 'a', title: 'T', body: 'B' });
    expect(transport).not.toHaveBeenCalled();
  });

  it('records success and failure status without logging the URL', async () => {
    const logger = silentLogger();
    const transport = vi.fn<WebhookTransport>(async () => ({ status: 500 }));
    const s = setup(transport, logger);
    const hook = await addHook(s);
    updateUserPreferences(s.db, s.alice.id, { notificationWebhook: { books: true } });
    await s.notifications.notify(s.alice.id, { source: 'books', kind: 'a', title: 'T', body: 'B' });
    const item = s.webhooks.list(s.alice.id)[0];
    expect(item).toMatchObject({ id: hook.id, lastStatus: 'http_500', disabled: false });
    expect(item?.lastErrorAt).toBeTruthy();
    const logged = JSON.stringify(logger.warn.mock.calls);
    expect(logged).toContain('discord.com');
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain('/api/webhooks');
  });

  it('disables a webhook after 5 consecutive failures and tells the user in-app', async () => {
    let status = 500;
    const transport: WebhookTransport = async () => ({ status });
    const s = setup(transport);
    await addHook(s);
    updateUserPreferences(s.db, s.alice.id, { notificationWebhook: { books: true } });
    for (let i = 0; i < WEBHOOK_DISABLE_AFTER_FAILURES - 1; i += 1) {
      await s.notifications.notify(s.alice.id, { source: 'books', kind: 'a', title: `T${i}`, body: 'B' });
    }
    expect(s.webhooks.list(s.alice.id)[0]?.disabled).toBe(false);
    // A success in between would reset the streak; here the 5th failure trips it.
    await s.notifications.notify(s.alice.id, { source: 'books', kind: 'a', title: 'last', body: 'B' });
    expect(s.webhooks.list(s.alice.id)[0]?.disabled).toBe(true);
    expect(s.webhooks.hasActive(s.alice.id)).toBe(false);
    const inbox = listNotifications(s.db, s.alice.id, { limit: 20 }).items;
    expect(inbox.some((n) => n.kind === 'webhook_disabled')).toBe(true);
    // Disabled: no more sends, even once the target recovers.
    status = 204;
    await s.notifications.notify(s.alice.id, { source: 'books', kind: 'a', title: 'after', body: 'B' });
    expect(s.webhooks.list(s.alice.id)[0]?.lastStatus).toBe('http_500');
  });

  it('a success resets the failure streak', async () => {
    let status = 500;
    const s = setup(async () => ({ status }));
    await addHook(s);
    updateUserPreferences(s.db, s.alice.id, { notificationWebhook: { books: true } });
    const send = (t: string) =>
      s.notifications.notify(s.alice.id, { source: 'books', kind: 'a', title: t, body: 'B' });
    for (let i = 0; i < 4; i += 1) await send(`f${i}`);
    status = 204;
    await send('ok');
    status = 500;
    for (let i = 0; i < 4; i += 1) await send(`g${i}`);
    expect(s.webhooks.list(s.alice.id)[0]?.disabled).toBe(false);
  });

  it('a successful test re-enables a disabled webhook', async () => {
    let status = 500;
    const s = setup(async () => ({ status }));
    const hook = await addHook(s);
    updateUserPreferences(s.db, s.alice.id, { notificationWebhook: { books: true } });
    for (let i = 0; i < WEBHOOK_DISABLE_AFTER_FAILURES; i += 1) {
      await s.notifications.notify(s.alice.id, { source: 'books', kind: 'a', title: `T${i}`, body: 'B' });
    }
    expect(s.webhooks.list(s.alice.id)[0]?.disabled).toBe(true);
    status = 204;
    expect(await s.webhooks.test(s.alice.id, hook.id)).toEqual({ ok: true, status: 'ok' });
    expect(s.webhooks.list(s.alice.id)[0]).toMatchObject({ disabled: false, lastStatus: 'ok' });
  });

  it('enforces max 3 webhooks', async () => {
    const s = setup(okTransport());
    await addHook(s);
    await addHook(s);
    await addHook(s);
    await expect(addHook(s)).rejects.toMatchObject({ httpStatus: 409 });
  });

  it('never exceeds 3 webhooks under parallel creates', async () => {
    const db = openDatabase(':memory:');
    const u = newUser(db, 1);
    const svc = createWebhookService({
      db,
      enabled: true,
      allowedHosts: ALLOWED,
      sessionSecret: TEST_SESSION_SECRET,
      logger: silentLogger(),
      lookup: async () => {
        await new Promise((r) => setTimeout(r, 5));
        return [{ address: '162.159.135.232', family: 4 }];
      },
      transport: okTransport(),
    });
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_v, i) =>
        svc.create(u.id, { label: `h${i}`, format: 'json', url: DISCORD_URL }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected.every((r) => (r.reason as { httpStatus?: number }).httpStatus === 409)).toBe(true);
    expect(svc.list(u.id)).toHaveLength(3);
  });

  it('counts concurrent delivery failures atomically', async () => {
    const transport: WebhookTransport = async () => {
      await new Promise((r) => setTimeout(r, 5));
      return { status: 500 };
    };
    const s = setup(transport);
    await addHook(s);
    const payload: WebhookPayload = {
      source: 'books',
      kind: 'a',
      title: 'T',
      body: 'B',
      link: null,
      createdAt: new Date().toISOString(),
    };
    await Promise.all([s.webhooks.deliver(s.alice.id, payload), s.webhooks.deliver(s.alice.id, payload)]);
    expect(s.db.prepare('SELECT failure_count AS n FROM user_webhooks').get()).toEqual({ n: 2 });
  });

  it('deliver is a no-op and test is refused when the kill switch is off', async () => {
    const transport = okTransport();
    const db = openDatabase(':memory:');
    const u = newUser(db, 1);
    db.prepare(
      `INSERT INTO user_webhooks (user_id, label, format, url, created_at) VALUES (?, 'x', 'json', ?, ?)`,
    ).run(u.id, DISCORD_URL, new Date().toISOString());
    const svc = createWebhookService({
      db,
      enabled: false,
      allowedHosts: ALLOWED,
      sessionSecret: TEST_SESSION_SECRET,
      logger: silentLogger(),
      lookup: publicLookup,
      transport,
    });
    await svc.deliver(u.id, {
      source: 'books',
      kind: 'a',
      title: 'T',
      body: 'B',
      link: null,
      createdAt: new Date().toISOString(),
    });
    await expect(svc.test(u.id, 1)).rejects.toMatchObject({ httpStatus: 403 });
    expect(transport).not.toHaveBeenCalled();
  });

  it('create rejects hosts that resolve privately with a clear reason', async () => {
    const db = openDatabase(':memory:');
    const u = newUser(db, 1);
    const svc = createWebhookService({
      db,
      enabled: true,
      allowedHosts: ALLOWED,
      sessionSecret: TEST_SESSION_SECRET,
      logger: silentLogger(),
      lookup: async () => [{ address: '10.0.0.7', family: 4 }],
      transport: okTransport(),
    });
    await expect(svc.create(u.id, { label: 'x', format: 'json', url: DISCORD_URL })).rejects.toMatchObject({
      httpStatus: 400,
      message: expect.stringContaining('non-public'),
    });
  });

  it('seals webhook URLs at rest and delivers to the plaintext URL', async () => {
    const transport = okTransport();
    const s = setup(transport);
    await addHook(s);

    const row = s.db.prepare<[], { url: string }>('SELECT url FROM user_webhooks').get();
    expect(row?.url).toBeDefined();
    expect(row?.url).not.toBe(DISCORD_URL);
    expect(row?.url.startsWith('v1:')).toBe(true);

    await s.webhooks.deliver(s.alice.id, {
      source: 'books',
      kind: 'available',
      title: 'T',
      body: 'B',
      link: null,
      createdAt: new Date().toISOString(),
    });
    expect(transport).toHaveBeenCalledTimes(1);
    expect((transport as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.url?.href).toBe(DISCORD_URL);
  });

  it('lazily re-seals legacy plaintext https URLs on first read', async () => {
    const transport = okTransport();
    const db = openDatabase(':memory:');
    const u = newUser(db, 1);
    db.prepare(
      `INSERT INTO user_webhooks (user_id, label, format, url, created_at) VALUES (?, 'legacy', 'json', ?, ?)`,
    ).run(u.id, DISCORD_URL, new Date().toISOString());

    const svc = createWebhookService({
      db,
      enabled: true,
      allowedHosts: ALLOWED,
      sessionSecret: TEST_SESSION_SECRET,
      logger: silentLogger(),
      lookup: publicLookup,
      transport,
    });

    const items = svc.list(u.id);
    expect(items).toHaveLength(1);
    expect(items[0]?.target).toBe('discord.com/api/webhooks/\u2026abcd');
    expect(items[0]?.disabled).toBe(false);

    const row = db.prepare<[], { url: string }>('SELECT url FROM user_webhooks').get();
    expect(row?.url).not.toBe(DISCORD_URL);
    expect(row?.url.startsWith('v1:')).toBe(true);

    await svc.deliver(u.id, {
      source: 'books',
      kind: 'available',
      title: 'T',
      body: 'B',
      link: null,
      createdAt: new Date().toISOString(),
    });
    expect(transport).toHaveBeenCalledTimes(1);
    expect((transport as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.url?.href).toBe(DISCORD_URL);
  });

  it('treats unopenable sealed URLs as disabled without throwing', async () => {
    const transport = okTransport();
    const s = setup(transport);
    await addHook(s);

    const logger = silentLogger();
    const rotatedSvc = createWebhookService({
      db: s.db,
      enabled: true,
      allowedHosts: ALLOWED,
      sessionSecret: 'different-rotated-session-secret-9876',
      logger,
      lookup: publicLookup,
      transport,
    });

    const items = rotatedSvc.list(s.alice.id);
    expect(items).toHaveLength(1);
    expect(items[0]?.target).toBe('unavailable');
    expect(items[0]?.disabled).toBe(true);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(DISCORD_URL);

    await expect(
      rotatedSvc.deliver(s.alice.id, {
        source: 'books',
        kind: 'available',
        title: 'T',
        body: 'B',
        link: null,
        createdAt: new Date().toISOString(),
      }),
    ).resolves.toBeUndefined();
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('webhook routes', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(opts: { env?: Record<string, string>; transport?: WebhookTransport; lookup?: LookupAllFn } = {}) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      APP_ORIGIN: 'https://home.example.com',
      ...(opts.env ?? {}),
    });
    const database = openDatabase(':memory:');
    db = database;
    const alice = newUser(database, 1);
    const bob = newUser(database, 2);
    const transport = opts.transport ?? okTransport();
    app = await buildApp({
      config,
      db: database,
      logger: false,
      webhookLookup: opts.lookup ?? publicLookup,
      webhookTransport: transport,
    });
    const sess = (u: AuthUser) => {
      const s = createSession(database, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
      return { id: u.id, cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, csrf: s.csrfToken };
    };
    return { app, db: database, a: sess(alice), b: sess(bob), transport };
  }

  type Sess = { cookie: string; csrf: string };
  const BASE = '/api/account/notifications/webhooks';
  const headers = (u: Sess) => ({ cookie: u.cookie, [CSRF_HEADER_NAME]: u.csrf });
  const create = (s: FastifyInstance, u: Sess, url = DISCORD_URL, label = 'My hook') =>
    s.inject({ method: 'POST', url: BASE, headers: headers(u), payload: { label, format: 'discord', url } });

  it('requires auth, and CSRF on every mutation', async () => {
    const t = await setup();
    expect((await t.app.inject({ method: 'GET', url: BASE })).statusCode).toBe(401);
    const noCsrf = { cookie: t.a.cookie };
    const payload = { label: 'x', format: 'discord', url: DISCORD_URL };
    expect((await t.app.inject({ method: 'POST', url: BASE, headers: noCsrf, payload })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'DELETE', url: `${BASE}/1`, headers: noCsrf })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/1/test`, headers: noCsrf })).statusCode).toBe(403);
  });

  it('creates, lists and deletes without ever returning the full URL', async () => {
    const t = await setup();
    const res = await create(t.app, t.a);
    expect(res.statusCode).toBe(201);
    expect(res.body).not.toContain(SECRET);
    expect(res.json()).toMatchObject({ label: 'My hook', format: 'discord', target: 'discord.com/api/webhooks/\u2026abcd' });

    const list = await t.app.inject({ method: 'GET', url: BASE, headers: { cookie: t.a.cookie } });
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain(SECRET);
    expect(list.body).not.toContain('123456');
    expect(list.json()).toMatchObject({ available: true, max: 3, allowedHosts: ALLOWED });
    expect(list.json().webhooks).toHaveLength(1);

    const id = (res.json() as { id: number }).id;
    expect((await t.app.inject({ method: 'DELETE', url: `${BASE}/${id}`, headers: headers(t.a) })).statusCode).toBe(204);
    expect((await t.app.inject({ method: 'DELETE', url: `${BASE}/${id}`, headers: headers(t.a) })).statusCode).toBe(404);
  });

  it.each([
    ['http', 'http://discord.com/api/webhooks/1/x', /https/],
    ['non-allowlisted host', 'https://example.com/hook', /not on the allowed list/],
    ['IP literal', 'https://1.1.1.1/hook', /IP addresses/],
    ['credentials', 'https://u:p@discord.com/x', /Credentials/],
  ])('rejects %s with a clear reason', async (_n, url, reason) => {
    const t = await setup();
    const res = await create(t.app, t.a, url);
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toMatch(reason);
  });

  it('rejects an allowlisted host that resolves to a private address', async () => {
    const t = await setup({ lookup: async () => [{ address: '192.168.1.5', family: 4 }] });
    const res = await create(t.app, t.a);
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toMatch(/non-public/);
  });

  it('rejects malformed bodies', async () => {
    const t = await setup();
    const res = await t.app.inject({
      method: 'POST',
      url: BASE,
      headers: headers(t.a),
      payload: { label: '', format: 'carrier-pigeon', url: DISCORD_URL },
    });
    expect(res.statusCode).toBe(400);
  });

  it('allows at most 3 webhooks per user', async () => {
    const t = await setup();
    for (let i = 0; i < 3; i += 1) expect((await create(t.app, t.a)).statusCode).toBe(201);
    expect((await create(t.app, t.a)).statusCode).toBe(409);
    // Another user is unaffected.
    expect((await create(t.app, t.b)).statusCode).toBe(201);
  });

  it("scopes webhooks per user: another user's id is a 404 for delete and test", async () => {
    const t = await setup();
    const id = ((await create(t.app, t.a)).json() as { id: number }).id;
    expect((await t.app.inject({ method: 'GET', url: BASE, headers: { cookie: t.b.cookie } })).json().webhooks).toEqual([]);
    expect((await t.app.inject({ method: 'DELETE', url: `${BASE}/${id}`, headers: headers(t.b) })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/${id}/test`, headers: headers(t.b) })).statusCode).toBe(404);
    // Still there for the owner.
    expect((await t.app.inject({ method: 'GET', url: BASE, headers: { cookie: t.a.cookie } })).json().webhooks).toHaveLength(1);
  });

  it('sends a test, reports failures without leaking the URL, and rate-limits to 3/min/user', async () => {
    const transport = vi.fn<WebhookTransport>(async () => ({ status: 404 }));
    const t = await setup({ transport });
    const id = ((await create(t.app, t.a)).json() as { id: number }).id;
    const first = await t.app.inject({ method: 'POST', url: `${BASE}/${id}/test`, headers: headers(t.a) });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ ok: false, status: 'http_404' });
    expect(first.body).not.toContain(SECRET);
    await t.app.inject({ method: 'POST', url: `${BASE}/${id}/test`, headers: headers(t.a) });
    await t.app.inject({ method: 'POST', url: `${BASE}/${id}/test`, headers: headers(t.a) });
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/${id}/test`, headers: headers(t.a) })).statusCode).toBe(429);
    expect(transport).toHaveBeenCalledTimes(3);
    // The limit is per user.
    const bobId = ((await create(t.app, t.b)).json() as { id: number }).id;
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/${bobId}/test`, headers: headers(t.b) })).statusCode).toBe(200);
    const listed = await t.app.inject({ method: 'GET', url: BASE, headers: { cookie: t.a.cookie } });
    expect(listed.json().webhooks[0]).toMatchObject({ lastStatus: 'http_404' });
  });

  it('is unavailable when USER_WEBHOOKS_ENABLED=false', async () => {
    const t = await setup({ env: { USER_WEBHOOKS_ENABLED: 'false' } });
    expect((await create(t.app, t.a)).statusCode).toBe(403);
    const list = await t.app.inject({ method: 'GET', url: BASE, headers: { cookie: t.a.cookie } });
    expect(list.json()).toMatchObject({ available: false });
    const sources = await t.app.inject({
      method: 'GET',
      url: '/api/account/notifications/sources',
      headers: { cookie: t.a.cookie },
    });
    expect(sources.json().webhookAvailable).toBe(false);
  });

  it('refuses the test endpoint with 403 when USER_WEBHOOKS_ENABLED=false', async () => {
    const t = await setup({ env: { USER_WEBHOOKS_ENABLED: 'false' } });
    t.db
      .prepare(`INSERT INTO user_webhooks (user_id, label, format, url, created_at) VALUES (?, 'x', 'json', ?, ?)`)
      .run(t.a.id, DISCORD_URL, new Date().toISOString());
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/1/test`, headers: headers(t.a) });
    expect(res.statusCode).toBe(403);
    expect(t.transport).not.toHaveBeenCalled();
  });

  it('honours USER_WEBHOOK_ALLOWED_HOSTS', async () => {
    const t = await setup({ env: { USER_WEBHOOK_ALLOWED_HOSTS: 'Example.org, ntfy.sh' } });
    expect((await create(t.app, t.a)).statusCode).toBe(400);
    expect((await create(t.app, t.a, 'https://hooks.example.org/x')).statusCode).toBe(201);
  });

  it('the sources endpoint reports one column per channel and the webhook toggle state', async () => {
    const t = await setup({
      env: {
        SHELFMARK_URL: 'http://192.168.1.20:8084',
        SEERR_URL: 'http://192.168.1.10:5055',
        SEERR_API_KEY: 'seerr-secret-key',
      },
    });
    updateUserPreferences(t.db, t.a.id, { notificationWebhook: { books: true } });
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/account/notifications/sources',
      headers: { cookie: t.a.cookie },
    });
    const body = res.json() as {
      webhookAvailable: boolean;
      channels: { id: string; available: boolean; prefKey: string }[];
      sources: { source: string; channels: Record<string, boolean> }[];
    };
    expect(body.webhookAvailable).toBe(true);
    expect(body.channels.map((c) => c.id)).toEqual(['email', 'webhook']);
    expect(body.channels.find((c) => c.id === 'webhook')?.prefKey).toBe('notificationWebhook');
    expect(body.sources.find((s) => s.source === 'books')?.channels).toEqual({ email: false, webhook: true });
    expect(body.sources.find((s) => s.source === 'seerr')?.channels['webhook']).toBe(false);
  });

  it('persists the webhook preference via the preferences endpoint', async () => {
    const t = await setup();
    const res = await t.app.inject({
      method: 'PUT',
      url: '/api/account/preferences',
      headers: headers(t.a),
      payload: { notificationWebhook: { books: true } },
    });
    expect(res.statusCode).toBe(200);
    expect(getUserPreferences(t.db, t.a.id).notificationWebhook).toEqual({ books: true });
  });
});
