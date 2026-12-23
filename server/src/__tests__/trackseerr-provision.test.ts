import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';
import { loadConfig } from '../config.js';
import { createTrackseerrClient } from '../providers/index.js';

const UNKNOWN = { detail: 'Unknown user in X-Api-User' };

function res(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 1,
    plexUserId: '55501',
    authProvider: 'plex',
    subject: null,
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
    ...overrides,
  };
}

function configWith(env: Record<string, string>) {
  return loadConfig({ NODE_ENV: 'test', SEERR_URL: '', SEERR_API_KEY: '', ...env });
}

const KEY_CONFIG = {
  TRACKSEERR_URL: 'http://192.168.1.10:5251',
  TRACKSEERR_API_KEY: 'trackseerr-secret-key',
};

interface Fake {
  readonly fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;
  adminCalls(): Array<{ headers: Record<string, string>; body: Record<string, unknown> }>;
}

/** Fake TrackSeerr: GET /api/account is unknown until provisioning succeeds. */
function fakeTrackseerr(adminResponses: Response[], accountExists = false): Fake {
  let provisioned = accountExists;
  const queue = [...adminResponses];
  const admin: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.pathname === '/api/admin/users/plex') {
      admin.push({
        headers: { ...(init?.headers as Record<string, string>) },
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      const next = queue.shift() ?? res({}, 500);
      if (next.status === 200 || next.status === 201) provisioned = true;
      return next;
    }
    if (url.pathname === '/api/account') {
      return provisioned ? res({ quotas: null, auto_approve: null }) : res(UNKNOWN, 401);
    }
    return res({}, 404);
  });
  return { fetchImpl, adminCalls: () => admin };
}

describe('TrackSeerr account provisioning', () => {
  it('creates the account with the admin key and no X-Api-User', async () => {
    const fake = fakeTrackseerr([res({ id: 9 }, 201)]);
    const client = createTrackseerrClient({ config: configWith(KEY_CONFIG), fetchImpl: fake.fetchImpl });
    const result = await client.ensureAccount(
      makeUser({ thumb: 'https://plex.tv/users/abc/avatar' }),
    );
    expect(result).toMatchObject({ service: 'trackseerr', status: 'created' });
    const calls = fake.adminCalls();
    expect(calls).toHaveLength(1);
    const headers = calls[0]!.headers;
    expect(headers['X-Api-Key']).toBe('trackseerr-secret-key');
    expect(Object.keys(headers).map((h) => h.toLowerCase())).not.toContain('x-api-user');
    expect(Object.keys(headers).some((h) => h.toLowerCase().startsWith('x-ts-'))).toBe(false);
    expect(calls[0]!.body).toEqual({
      plex_id: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: 'https://plex.tv/users/abc/avatar',
    });
  });

  it('omits thumb unless it is an https://plex.tv URL', async () => {
    const fake = fakeTrackseerr([res({}, 201)]);
    const client = createTrackseerrClient({ config: configWith(KEY_CONFIG), fetchImpl: fake.fetchImpl });
    await client.ensureAccount(makeUser({ thumb: 'https://evil.example/a.png' }));
    expect(fake.adminCalls()[0]!.body).not.toHaveProperty('thumb');
  });

  it('reports linked when the account already existed upstream (200)', async () => {
    const fake = fakeTrackseerr([res({}, 200)]);
    const client = createTrackseerrClient({ config: configWith(KEY_CONFIG), fetchImpl: fake.fetchImpl });
    await expect(client.ensureAccount(makeUser())).resolves.toMatchObject({
      service: 'trackseerr',
      status: 'linked',
    });
  });

  it('maps 409 to failed with the username detail', async () => {
    const fake = fakeTrackseerr([res({ detail: 'taken' }, 409)]);
    const client = createTrackseerrClient({ config: configWith(KEY_CONFIG), fetchImpl: fake.fetchImpl });
    await expect(client.ensureAccount(makeUser())).resolves.toEqual({
      service: 'trackseerr',
      status: 'failed',
      detail: 'TrackSeerr username belongs to another or removed account',
    });
  });

  it('maps 422 to failed when no email was sent', async () => {
    const fake = fakeTrackseerr([res({ detail: 'bad thumb' }, 422)]);
    const client = createTrackseerrClient({ config: configWith(KEY_CONFIG), fetchImpl: fake.fetchImpl });
    const result = await client.ensureAccount(makeUser({ email: null }));
    expect(result.status).toBe('failed');
    expect(result.detail).toContain('TrackSeerr provisioning failed: bad thumb');
    expect(fake.adminCalls()).toHaveLength(1);
  });

  it('retries exactly once without email on 422, then maps normally', async () => {
    const fake = fakeTrackseerr([res({ detail: 'bad email' }, 422), res({}, 201)]);
    const client = createTrackseerrClient({ config: configWith(KEY_CONFIG), fetchImpl: fake.fetchImpl });
    const result = await client.ensureAccount(makeUser());
    expect(result.status).toBe('created');
    const calls = fake.adminCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0]!.body).toHaveProperty('email');
    expect(calls[1]!.body).not.toHaveProperty('email');
  });

  it('retries once on 422 and fails if the retry is also 422', async () => {
    const fake = fakeTrackseerr([res({ detail: 'a' }, 422), res({ detail: 'b' }, 422)]);
    const client = createTrackseerrClient({ config: configWith(KEY_CONFIG), fetchImpl: fake.fetchImpl });
    const result = await client.ensureAccount(makeUser());
    expect(result.status).toBe('failed');
    expect(fake.adminCalls()).toHaveLength(2);
  });

  it('maps 404 from an older TrackSeerr to missing', async () => {
    const fake = fakeTrackseerr([res({ detail: 'Not Found' }, 404)]);
    const client = createTrackseerrClient({ config: configWith(KEY_CONFIG), fetchImpl: fake.fetchImpl });
    await expect(client.ensureAccount(makeUser())).resolves.toEqual({
      service: 'trackseerr',
      status: 'missing',
      detail: 'TrackSeerr does not support account creation yet',
    });
  });

  it('refuses a non-digit Plex id without calling the admin route', async () => {
    const fake = fakeTrackseerr([res({}, 201)]);
    const client = createTrackseerrClient({ config: configWith(KEY_CONFIG), fetchImpl: fake.fetchImpl });
    const result = await client.ensureAccount(makeUser({ plexUserId: 'abc-1' }));
    expect(result.status).toBe('failed');
    expect(fake.adminCalls()).toHaveLength(0);
  });

  it('reports missing without an admin call when only the internal secret is configured', async () => {
    const fake = fakeTrackseerr([res({}, 201)]);
    const client = createTrackseerrClient({
      config: configWith({
        TRACKSEERR_URL: 'http://192.168.1.10:5251',
        TRACKSEERR_API_KEY: '',
        TRACKSEERR_INTERNAL_SECRET: 'x'.repeat(48),
      }),
      fetchImpl: fake.fetchImpl,
    });
    await expect(client.ensureAccount(makeUser())).resolves.toEqual({
      service: 'trackseerr',
      status: 'missing',
      detail: 'TrackSeerr API key not configured; cannot create accounts',
    });
    expect(fake.adminCalls()).toHaveLength(0);
  });

  it('links an existing user without touching the admin route', async () => {
    const fake = fakeTrackseerr([], true);
    const client = createTrackseerrClient({ config: configWith(KEY_CONFIG), fetchImpl: fake.fetchImpl });
    await expect(client.ensureAccount(makeUser())).resolves.toMatchObject({
      service: 'trackseerr',
      status: 'linked',
    });
    expect(fake.adminCalls()).toHaveLength(0);
  });
});
