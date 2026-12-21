import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { BrandingResponseSchema, HealthResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { sanitizeSvg } from '../services/brandingAssets.js';

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

const CLEAN_ANIMATED_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"><animate attributeName="r" values="2;4;2" dur="2s" repeatCount="indefinite" /></circle></svg>',
  'utf8',
);

function multipartBody(fieldName: string, filename: string, mime: string, content: Buffer) {
  const boundary = '----homelobbyTestBoundary12345';
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
    'utf8',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat([head, content, tail]),
  };
}

let apps: FastifyInstance[] = [];
let tempDirs: string[] = [];

afterEach(async () => {
  for (const app of apps) await app.close();
  apps = [];
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  tempDirs = [];
});

async function setup(env: Record<string, string> = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'homelobby-branding-'));
  tempDirs.push(dataDir);
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', DATA_DIR: dataDir, ...env });
  const db = openDatabase(':memory:');
  const actor = (plexUserId: string, role: 'user' | 'admin') => {
    const user = upsertUser(db, { plexUserId, username: `u${plexUserId}`, email: null, thumb: null, role });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    return {
      withCsrf: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, [CSRF_HEADER_NAME]: session.csrfToken },
      noCsrf: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    };
  };
  const app = await buildApp({ config, db, logger: false });
  apps.push(app);
  return { app, db, dataDir, admin: actor('1', 'admin'), user: actor('2', 'user') };
}

describe('branding routes and asset service', () => {
  it('returns 404 for unknown assets without auth', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/branding/asset/nonexistent.png' });
    expect(res.statusCode).toBe(404);
  });

  it('rejects missing auth (401), non-admin (403), and missing CSRF (403)', async () => {
    const h = await setup();
    const form = multipartBody('file', 'logo.png', 'image/png', PNG_1X1);

    const noAuth = await h.app.inject({
      method: 'POST',
      url: '/api/admin/branding/logo',
      headers: { 'content-type': form.contentType },
      payload: form.payload,
    });
    expect(noAuth.statusCode).toBe(401);

    const nonAdmin = await h.app.inject({
      method: 'POST',
      url: '/api/admin/branding/logo',
      headers: { ...h.user.withCsrf, 'content-type': form.contentType },
      payload: form.payload,
    });
    expect(nonAdmin.statusCode).toBe(403);

    const noCsrf = await h.app.inject({
      method: 'POST',
      url: '/api/admin/branding/logo',
      headers: { ...h.admin.noCsrf, 'content-type': form.contentType },
      payload: form.payload,
    });
    expect(noCsrf.statusCode).toBe(403);
  });

  it('uploads a PNG logo, surfaces it in /api/health, and serves it publicly', async () => {
    const h = await setup();
    const form = multipartBody('file', 'ignored-client-name.png', 'image/png', PNG_1X1);
    const expectedSha = crypto.createHash('sha256').update(PNG_1X1).digest('hex');
    const expectedUrl = `/api/branding/asset/${expectedSha}.png`;

    const upload = await h.app.inject({
      method: 'POST',
      url: '/api/admin/branding/logo',
      headers: { ...h.admin.withCsrf, 'content-type': form.contentType },
      payload: form.payload,
    });
    expect(upload.statusCode).toBe(200);
    expect(BrandingResponseSchema.parse(upload.json())).toEqual({
      logoUrl: expectedUrl,
      loginArtUrl: null,
      logoScale: 1,
    });

    const health = await h.app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    const healthJson = HealthResponseSchema.parse(health.json());
    expect(healthJson.appLogoUrl).toBe(expectedUrl);
    expect(healthJson.loginArtUrl).toBeNull();

    const asset = await h.app.inject({ method: 'GET', url: expectedUrl });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toBe('image/png');
    expect(asset.headers['cache-control']).toBe('public, max-age=3600, immutable');
    expect(asset.rawPayload).toEqual(PNG_1X1);
  });

  it('rejects SVG with <script> and accepts clean animated SVG with strict CSP', async () => {
    const h = await setup();
    const evilSvg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      'utf8',
    );
    const evilForm = multipartBody('file', 'evil.svg', 'image/svg+xml', evilSvg);
    const evilRes = await h.app.inject({
      method: 'POST',
      url: '/api/admin/branding/login-art',
      headers: { ...h.admin.withCsrf, 'content-type': evilForm.contentType },
      payload: evilForm.payload,
    });
    expect(evilRes.statusCode).toBe(400);

    const goodForm = multipartBody('file', 'art.svg', 'image/svg+xml', CLEAN_ANIMATED_SVG);
    const goodRes = await h.app.inject({
      method: 'POST',
      url: '/api/admin/branding/login-art',
      headers: { ...h.admin.withCsrf, 'content-type': goodForm.contentType },
      payload: goodForm.payload,
    });
    expect(goodRes.statusCode).toBe(200);
    const parsed = BrandingResponseSchema.parse(goodRes.json());
    expect(parsed.loginArtUrl).toMatch(/^\/api\/branding\/asset\/[a-f0-9]{64}\.svg$/);

    const asset = await h.app.inject({ method: 'GET', url: parsed.loginArtUrl! });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toBe('image/svg+xml');
    expect(asset.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'");
    expect(asset.body).toContain('<animate');
  });

  it.each([
    ['foreignObject', '<svg><foreignObject><div>x</div></foreignObject></svg>'],
    ['event handler', '<svg onload="alert(1)"><rect width="10" height="10"/></svg>'],
    ['javascript href', '<svg><a href="javascript:alert(1)"><rect width="10" height="10"/></a></svg>'],
    ['external use', '<svg><use href="https://evil.example/a.svg#x"/></svg>'],
    ['DOCTYPE entity', '<!DOCTYPE svg [<!ENTITY x "y">]><svg>&x;</svg>'],
  ])('sanitizeSvg rejects %s', (_name, svgText) => {
    const res = sanitizeSvg(Buffer.from(svgText, 'utf8'));
    expect(res.ok).toBe(false);
  });

  it('sanitizeSvg strips unknown elements without rejecting', () => {
    const res = sanitizeSvg(
      Buffer.from('<svg><metadata><rdf>ignored</rdf></metadata><rect width="10" height="10" /></svg>', 'utf8'),
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      const out = res.data.toString('utf8');
      expect(out).not.toContain('metadata');
      expect(out).not.toContain('ignored');
      expect(out).toContain('<rect');
    }
  });

  it('sanitizeSvg preserves local <use> references into <defs>', () => {
    const res = sanitizeSvg(
      Buffer.from('<svg><defs><path id="letters" d="M1 2 L3 4"/></defs><use href="#letters"/></svg>', 'utf8'),
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      const out = res.data.toString('utf8');
      expect(out).toContain('<use');
      expect(out).toContain('id="letters"');
      expect(out).toContain('d="M1 2 L3 4"');
    }
  });

  it('sanitizeSvg preserves SVG filter primitives', () => {
    const res = sanitizeSvg(
      Buffer.from(
        '<svg><filter id="b"><feGaussianBlur stdDeviation="2"/><feMerge><feMergeNode in="SourceGraphic"/></feMerge></filter><rect width="10" height="10" filter="url(#b)"/></svg>',
        'utf8',
      ),
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      const out = res.data.toString('utf8');
      expect(out).toContain('<feGaussianBlur');
      expect(out).toContain('<feMerge');
      expect(out).toContain('<feMergeNode');
    }
  });

  it('rejects oversized logo (>2 MB), oversized login-art (>10 MB), and invalid magic bytes', async () => {
    const h = await setup();

    const bigLogo = Buffer.concat([PNG_1X1, Buffer.alloc(2 * 1024 * 1024 + 100)]);
    const bigLogoForm = multipartBody('file', 'big.png', 'image/png', bigLogo);
    const bigLogoRes = await h.app.inject({
      method: 'POST',
      url: '/api/admin/branding/logo',
      headers: { ...h.admin.withCsrf, 'content-type': bigLogoForm.contentType },
      payload: bigLogoForm.payload,
    });
    expect(bigLogoRes.statusCode).toBe(400);

    const bigArt = Buffer.concat([PNG_1X1, Buffer.alloc(10 * 1024 * 1024 + 1024)]);
    const bigArtForm = multipartBody('file', 'huge.png', 'image/png', bigArt);
    const bigArtRes = await h.app.inject({
      method: 'POST',
      url: '/api/admin/branding/login-art',
      headers: { ...h.admin.withCsrf, 'content-type': bigArtForm.contentType },
      payload: bigArtForm.payload,
    });
    expect(bigArtRes.statusCode).toBe(400);

    const badMagic = multipartBody('file', 'fake.png', 'image/png', Buffer.from('not really a png', 'utf8'));
    const badMagicRes = await h.app.inject({
      method: 'POST',
      url: '/api/admin/branding/logo',
      headers: { ...h.admin.withCsrf, 'content-type': badMagic.contentType },
      payload: badMagic.payload,
    });
    expect(badMagicRes.statusCode).toBe(400);
  });

  it('DELETE /api/admin/branding/logo clears the uploaded logo and falls back to APP_LOGO_URL', async () => {
    const h = await setup({ APP_LOGO_URL: 'https://cdn.example.com/fallback.png' });
    const form = multipartBody('file', 'logo.png', 'image/png', PNG_1X1);

    const up = await h.app.inject({
      method: 'POST',
      url: '/api/admin/branding/logo',
      headers: { ...h.admin.withCsrf, 'content-type': form.contentType },
      payload: form.payload,
    });
    expect(up.statusCode).toBe(200);
    const uploadedUrl = BrandingResponseSchema.parse(up.json()).logoUrl!;

    const del = await h.app.inject({
      method: 'DELETE',
      url: '/api/admin/branding/logo',
      headers: h.admin.withCsrf,
    });
    expect(del.statusCode).toBe(200);
    expect(BrandingResponseSchema.parse(del.json())).toEqual({
      logoUrl: 'https://cdn.example.com/fallback.png',
      loginArtUrl: null,
      logoScale: 1,
    });

    const health = await h.app.inject({ method: 'GET', url: '/api/health' });
    expect(HealthResponseSchema.parse(health.json()).appLogoUrl).toBe('https://cdn.example.com/fallback.png');

    const oldAsset = await h.app.inject({ method: 'GET', url: uploadedUrl });
    expect(oldAsset.statusCode).toBe(404);
  });

  it('PUT /api/admin/branding/logo-scale persists scale and surfaces it in /api/health', async () => {
    const h = await setup();

    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/branding/logo-scale',
      headers: { ...h.admin.withCsrf, 'content-type': 'application/json' },
      payload: JSON.stringify({ scale: 1.6 }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(BrandingResponseSchema.parse(res.json())).toEqual({
      logoUrl: null,
      loginArtUrl: null,
      logoScale: 1.6,
    });

    const health = await h.app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(HealthResponseSchema.parse(health.json()).logoScale).toBe(1.6);
  });

  it('PUT /api/admin/branding/logo-scale rejects out-of-range scale (400) and unauthorized requests (401/403)', async () => {
    const h = await setup();

    const badScale = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/branding/logo-scale',
      headers: { ...h.admin.withCsrf, 'content-type': 'application/json' },
      payload: JSON.stringify({ scale: 9 }),
    });
    expect(badScale.statusCode).toBe(400);

    const noAuth = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/branding/logo-scale',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ scale: 1.2 }),
    });
    expect(noAuth.statusCode).toBe(401);

    const nonAdmin = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/branding/logo-scale',
      headers: { ...h.user.withCsrf, 'content-type': 'application/json' },
      payload: JSON.stringify({ scale: 1.2 }),
    });
    expect(nonAdmin.statusCode).toBe(403);

    const noCsrf = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/branding/logo-scale',
      headers: { ...h.admin.noCsrf, 'content-type': 'application/json' },
      payload: JSON.stringify({ scale: 1.2 }),
    });
    expect(noCsrf.statusCode).toBe(403);
  });
});
