import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { HealthResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/index.js';
import { APP_VERSION } from '../version.js';
import type { FastifyInstance } from 'fastify';

const EXPECTED_VERSION = (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;

describe('GET /api/health', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it('returns 200 with canonical health payload and security headers', async () => {
    const config = loadConfig({ NODE_ENV: 'test' });
    app = await buildApp({
      config,
      logger: false,
      db: openDatabase(':memory:'),
      startBackgroundWorkers: false,
    });

    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);

    const body = HealthResponseSchema.parse(res.json());
    expect(body.status).toBe('ok');
    expect(body.service).toBe('homelobby');
    expect(APP_VERSION).toBe(EXPECTED_VERSION);
    expect(body.version).toBe(EXPECTED_VERSION);
    expect(body.appName).toBe('Home Lobby');
    expect(body.appLogoUrl).toBeNull();
    expect(body.landingPage).toBeNull();

    // Custom branding URL validation
    const customConfig = loadConfig({
      NODE_ENV: 'test',
      APP_NAME: 'R0nTube',
      APP_LOGO_URL: 'https://assets.example.com/r0ntube-mark.svg',
    });
    expect(customConfig.appName).toBe('R0nTube');
    expect(customConfig.appLogoUrl).toBe('https://assets.example.com/r0ntube-mark.svg');

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        APP_LOGO_URL: 'javascript:alert(1)',
      }),
    ).toThrow();

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    const csp = String(res.headers['content-security-policy'] ?? '');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });
});
