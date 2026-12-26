import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { ConfigError, loadConfig } from '../config.js';
import { openDatabase } from '../db/index.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import type { IntegrationDescriptor } from '../integrations/types.js';
import { createPrettyStream } from '../logging/prettyStream.js';
import { createBrandingAssets } from '../services/brandingAssets.js';
import { buildStartupReport, startupSummaryLines } from '../services/startupReport.js';

const SECRET = 'test-session-secret-0123456789abcdef';

interface Sink {
  readonly out: string[];
  readonly err: string[];
  readonly stream: ReturnType<typeof createPrettyStream>;
}

function makeSink(logLevel: 'info' | 'debug' = 'info'): Sink {
  const out: string[] = [];
  const err: string[] = [];
  const stream = createPrettyStream({
    logLevel,
    color: false,
    stdout: { write: (t) => out.push(t) },
    stderr: { write: (t) => err.push(t) },
  });
  return { out, err, stream };
}

function pino(fields: Record<string, unknown>): string {
  // 2026-12-24T17:20:01Z, read back in UTC because the test pins TZ.
  return JSON.stringify({ level: 40, time: Date.UTC(2026, 11, 24, 17, 20, 1), pid: 1, hostname: 'h', ...fields });
}

describe('prettyStream', () => {
  beforeAll(() => {
    process.env['TZ'] = 'UTC';
  });

  it('formats a pino line as one readable line', () => {
    const sink = makeSink();
    sink.stream.write(
      `${pino({ component: 'seerr', msg: 'Request to upstream failed', status: 502, durationMs: 812, reqId: 'req-1' })}\n`,
    );
    expect(sink.out).toEqual([
      '2026-12-24 17:20:01 WARN  [seerr] Request to upstream failed  status=502 durationMs=812\n',
    ]);
  });

  it('quotes strings with spaces, stringifies objects and truncates long values', () => {
    const sink = makeSink();
    sink.stream.write(
      pino({ level: 30, msg: 'x', note: 'two words', nested: { a: 1 }, long: 'y'.repeat(300) }),
    );
    const line = sink.out[0] ?? '';
    expect(line).toContain('INFO  x');
    expect(line).toContain('note="two words"');
    expect(line).toContain('nested={"a":1}');
    expect(line).toContain(`long=${'y'.repeat(200)}…`);
    expect(line).not.toContain('y'.repeat(201));
  });

  it('prints redacted values as they arrive', () => {
    const sink = makeSink();
    sink.stream.write(pino({ level: 30, msg: 'saved', apiKey: '[REDACTED]' }));
    expect(sink.out[0]).toContain('apiKey=[REDACTED]');
  });

  it('passes a line that is not JSON through unchanged', () => {
    const sink = makeSink();
    sink.stream.write('plain text from a library\n');
    expect(sink.out).toEqual(['plain text from a library\n']);
  });

  it('prints the stack only for errors, or at debug level', () => {
    const err = { type: 'TypeError', message: 'boom', stack: 'TypeError: boom\n    at a.ts:1' };
    const warn = makeSink('info');
    warn.stream.write(pino({ level: 40, msg: 'careful', err }));
    expect(warn.out[0]).toContain('err="TypeError: boom"');
    expect(warn.out[0]).not.toContain('at a.ts');

    const error = makeSink('info');
    error.stream.write(pino({ level: 50, msg: 'failed', err }));
    expect(error.out).toEqual([]);
    expect(error.err[0]).toContain('ERROR');
    expect(error.err[0]).toContain('\n  TypeError: boom\n      at a.ts:1\n');

    const debug = makeSink('debug');
    debug.stream.write(pino({ level: 40, msg: 'careful', err }));
    expect(debug.out[0]).toContain('  at a.ts:1');
  });
});

describe('loadConfig errors', () => {
  it('names an invalid variable without echoing its value', () => {
    let caught: unknown;
    try {
      loadConfig({ NODE_ENV: 'test', PORT: 'hunter2-not-a-port' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const message = (caught as ConfigError).message;
    expect(message).toContain('Home Lobby cannot start: fix these environment variables:');
    expect(message).toContain('  - PORT:');
    expect(message).not.toContain('hunter2');
  });

  it('does not echo a rejected enum value', () => {
    expect(() => loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'sekrit' })).toThrow(/LOG_LEVEL: must be one of/);
    expect(() => loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'sekrit' })).not.toThrow(/sekrit/);
  });

  it('requires SESSION_SECRET in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(ConfigError);
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/SESSION_SECRET/);
  });

  it('rejects weak or placeholder SESSION_SECRET values in production, without echoing them', () => {
    const bad = [
      'change-me-to-a-64-char-random-hex-secret',
      'x'.repeat(20),
      `${'a1'.repeat(20)}-replace-me`,
      `${'a1'.repeat(20)}-example`,
      `${'a1'.repeat(20)}dev-only-insecure`,
      'Changeme'.padEnd(40, '0'),
    ];
    for (const secret of bad) {
      let caught: unknown;
      try {
        loadConfig({ NODE_ENV: 'production', SESSION_SECRET: secret });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ConfigError);
      expect((caught as ConfigError).message).toContain('SESSION_SECRET');
      expect((caught as ConfigError).message).not.toContain(secret);
    }
    expect(loadConfig({ NODE_ENV: 'production', SESSION_SECRET: 'a1b2c3d4'.repeat(8) }).sessionSecret).toHaveLength(64);
    expect(loadConfig({ NODE_ENV: 'test' }).sessionSecret).toBe('dev-only-insecure-session-secret');
  });

  it('defaults the level by environment and the format to pretty', () => {
    expect(loadConfig({ NODE_ENV: 'production', SESSION_SECRET: SECRET }).logLevel).toBe('info');
    expect(loadConfig({ NODE_ENV: 'test' }).logLevel).toBe('debug');
    expect(loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'warn', LOG_FORMAT: 'json' })).toMatchObject({
      logLevel: 'warn',
      logFormat: 'json',
    });
    expect(loadConfig({ NODE_ENV: 'test' }).logFormat).toBe('pretty');
  });
});

describe('request log', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function start(sink: Sink): Promise<FastifyInstance> {
    app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, LOG_LEVEL: 'debug' }),
      db: openDatabase(':memory:'),
      logStream: sink.stream,
      startBackgroundWorkers: false,
    });
    return app;
  }

  it('is silent for the health check', async () => {
    const sink = makeSink('debug');
    const instance = await start(sink);
    sink.out.length = 0;
    await instance.inject({ method: 'GET', url: '/api/health' });
    expect(sink.out.filter((l) => l.includes('/api/health'))).toEqual([]);
  });

  it('logs one info line for an unknown API route, without the query string', async () => {
    const sink = makeSink('debug');
    const instance = await start(sink);
    sink.out.length = 0;
    const res = await instance.inject({ method: 'GET', url: '/api/no-such-route?token=abc123' });
    expect(res.statusCode).toBe(404);
    const lines = sink.out.filter((l) => l.includes('/api/no-such-route'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ INFO {2}\[http\] GET \/api\/no-such-route 404 \d+ms/);
    expect(lines[0]).not.toContain('abc123');
    expect(lines[0]).not.toContain('token');
  });

  it('logs a warning with the client address for an unauthenticated protected route', async () => {
    const sink = makeSink('debug');
    const instance = await start(sink);
    sink.out.length = 0;
    const res = await instance.inject({ method: 'GET', url: '/api/features' });
    expect(res.statusCode).toBe(401);
    const lines = sink.out.filter((l) => l.includes('/api/features'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ WARN {2}\[http\] GET \/api\/features 401 \d+ms {2}ip=/);
  });
});

describe('startup report', () => {
  const fake: IntegrationDescriptor = {
    slug: 'fake-second',
    name: 'Fake Second',
    description: 'test integration',
    categories: ['utilities'],
    icon: 'radio',
    envKeys: ['FAKE_SECOND_URL', 'FAKE_SECOND_KEY'],
    capabilities: [],
    create: () => ({}),
  };

  function report(env: Record<string, string>) {
    const integrations = createDefaultIntegrationRegistry();
    integrations.register(fake);
    const config = loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, ...env });
    return buildStartupReport(config, integrations.list());
  }

  const messages = (env: Record<string, string>): string[] =>
    startupSummaryLines(report(env)).map((l) => l.message);

  it('puts a fully set integration in the Connected line', () => {
    const rep = report({ FAKE_SECOND_URL: 'http://fake.local', FAKE_SECOND_KEY: 'k' });
    expect(rep.integrations.find((i) => i.slug === 'fake-second')).toMatchObject({
      configured: true,
      state: 'configured',
      missing: [],
    });
    const connected = messages({ FAKE_SECOND_URL: 'http://fake.local', FAKE_SECOND_KEY: 'k' }).find((m) =>
      m.startsWith('Connected integrations:'),
    );
    expect(connected).toContain('Fake Second');
  });

  it('flags a partly set integration naming only the missing key', () => {
    const env = { FAKE_SECOND_URL: 'http://fake.local' };
    const rep = report(env);
    expect(rep.integrations.find((i) => i.slug === 'fake-second')).toMatchObject({
      configured: false,
      state: 'partial',
      missing: ['FAKE_SECOND_KEY'],
    });
    const lines = startupSummaryLines(rep);
    const warn = lines.find((l) => l.level === 'warn' && l.message.startsWith('Fake Second'));
    expect(warn?.message).toBe('Fake Second is partly configured: set FAKE_SECOND_KEY or remove the others');
    const text = lines.map((l) => l.message).join('\n');
    expect(text).not.toContain('fake.local');
    expect(lines.find((l) => l.message.startsWith('Available but not set up:'))?.message).not.toContain('Fake Second');
    expect(lines.find((l) => l.message.startsWith('Connected integrations:'))?.message ?? '').not.toContain(
      'Fake Second',
    );
  });

  it('lists an unset integration under Available but not set up', () => {
    const rep = report({});
    expect(rep.integrations.find((i) => i.slug === 'fake-second')).toMatchObject({ state: 'unconfigured' });
    const available = messages({}).find((m) => m.startsWith('Available but not set up:'));
    expect(available).toContain('Fake Second');
    expect(messages({}).some((m) => m.includes('partly configured'))).toBe(false);
  });

  it('counts an integration with no variables as configured and keeps warnings last', () => {
    const rep = buildStartupReport(
      loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET, READ_ONLY: 'true' }),
      [{ ...fake, slug: 'no-keys', name: 'No Keys', envKeys: [] }],
    );
    const lines = startupSummaryLines(rep);
    expect(lines[0]).toEqual({ level: 'info', message: 'Connected integrations: No Keys' });
    expect(lines[lines.length - 1]?.level).toBe('warn');
    expect(lines[lines.length - 1]?.message).toContain('READ_ONLY');
  });

  it('never prints a secret value', () => {
    const env = { FAKE_SECOND_URL: 'http://fake.local', FAKE_SECOND_KEY: 'super-secret-key-value' };
    expect(messages(env).join('\n')).not.toContain('super-secret-key-value');
    expect(messages({ FAKE_SECOND_KEY: 'super-secret-key-value' }).join('\n')).not.toContain(
      'super-secret-key-value',
    );
  });

  it('warns about risky production settings and READ_ONLY', () => {
    const risky = report({ NODE_ENV: 'production', COOKIE_SECURE: 'false', READ_ONLY: 'true' }).warnings.join('\n');
    expect(risky).toContain('READ_ONLY');
    expect(risky).toContain('COOKIE_SECURE');
    expect(risky).not.toContain('TRUST_PROXY');
    expect(report({ NODE_ENV: 'production' }).warnings).toEqual([]);
  });

  it('is exposed on the app', async () => {
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET: SECRET }),
      db: openDatabase(':memory:'),
      logger: false,
      startBackgroundWorkers: false,
    });
    expect(app.startupReport.integrations.length).toBeGreaterThan(0);
    await app.close();
  });
});

describe('branding asset read warnings', () => {
  it('warns once per process about a file missing from the data volume', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-branding-'));
    try {
      const warnings: Array<{ obj: object; msg: string }> = [];
      const assets = createBrandingAssets({
        dataDir,
        fallbackLogoUrl: undefined,
        db: openDatabase(':memory:'),
        logger: { warn: (obj, msg) => warnings.push({ obj, msg }) },
      });
      const saved = assets.setLogo(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>'),
        'image/svg+xml',
      );
      const file = decodeURIComponent((saved.logoUrl ?? '').split('/').pop() ?? '');
      expect(file).not.toBe('');
      fs.rmSync(path.join(dataDir, 'branding', file));
      warnings.length = 0;

      expect(assets.asset(file)).toBeNull();
      expect(assets.asset(file)).toBeNull();

      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.msg).toBe(
        'Branding file is missing from the data volume; re-upload it in Settings > Branding',
      );
      expect(warnings[0]?.obj).toEqual({ component: 'branding', file });
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
