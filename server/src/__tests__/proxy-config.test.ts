import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/index.js';

describe('TRUST_PROXY config and Fastify trustProxy', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it('defaults trustProxy to false when TRUST_PROXY is unset or "false"', () => {
    expect(loadConfig({ NODE_ENV: 'test' }).trustProxy).toBe(false);
    expect(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: '' }).trustProxy).toBe(false);
    expect(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: 'false' }).trustProxy).toBe(false);
  });

  it('parses TRUST_PROXY=true as boolean true', () => {
    expect(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: 'true' }).trustProxy).toBe(true);
  });

  it('parses TRUST_PROXY IP or CIDR as a trimmed string', () => {
    expect(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: '172.17.0.1' }).trustProxy).toBe(
      '172.17.0.1',
    );
    expect(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: ' 172.17.0.0/16 ' }).trustProxy).toBe(
      '172.17.0.0/16',
    );
  });

  it('respects X-Forwarded-For from 127.0.0.1 when TRUST_PROXY=127.0.0.1', async () => {
    const config = loadConfig({ NODE_ENV: 'test', TRUST_PROXY: '127.0.0.1' });
    app = await buildApp({
      config,
      logger: false,
      db: openDatabase(':memory:'),
      startBackgroundWorkers: false,
    });
    app.get('/__test-ip', async (request) => ({ ip: request.ip }));

    const trustedRes = await app.inject({
      method: 'GET',
      url: '/__test-ip',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.42' },
    });
    expect(trustedRes.statusCode).toBe(200);
    expect(trustedRes.json()).toEqual({ ip: '203.0.113.42' });

    const untrustedRes = await app.inject({
      method: 'GET',
      url: '/__test-ip',
      remoteAddress: '10.0.0.5',
      headers: { 'x-forwarded-for': '203.0.113.42' },
    });
    expect(untrustedRes.statusCode).toBe(200);
    expect(untrustedRes.json()).toEqual({ ip: '10.0.0.5' });
  });

  it('ignores X-Forwarded-For when TRUST_PROXY=false', async () => {
    const config = loadConfig({ NODE_ENV: 'test', TRUST_PROXY: 'false' });
    app = await buildApp({
      config,
      logger: false,
      db: openDatabase(':memory:'),
      startBackgroundWorkers: false,
    });
    app.get('/__test-ip', async (request) => ({ ip: request.ip }));

    const res = await app.inject({
      method: 'GET',
      url: '/__test-ip',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.42' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ip: '127.0.0.1' });
  });

  it('falls back to defaults when optional env vars are empty strings', () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: '',
      SESSION_TTL_DAYS: '',
      PLEX_CLIENT_IDENTIFIER: '   ',
      STATUS_PROBE_INTERVAL_MS: '',
      STATUS_PROBE_TIMEOUT_MS: '',
      TAUTULLI_CACHE_TTL_MS: '',
    });

    expect(config.cookieSecureOverride).toBeUndefined();
    expect(config.sessionTtlDays).toBe(14);
    expect(config.plexClientIdentifier).toBe('homelobby');
    expect(config.statusProbeIntervalMs).toBe(60000);
    expect(config.statusProbeTimeoutMs).toBe(5000);
    expect(config.tautulliCacheTtlMs).toBe(120000);
  });

  it('sets Permissions-Policy header on responses', async () => {
    const config = loadConfig({ NODE_ENV: 'test' });
    app = await buildApp({
      config,
      logger: false,
      db: openDatabase(':memory:'),
      startBackgroundWorkers: false,
    });

    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['permissions-policy']).toBe(
      'camera=(), microphone=(), geolocation=(), payment=()',
    );
  });
});
