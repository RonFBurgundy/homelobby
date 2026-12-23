import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  fetchAuthMe,
  fetchHealth,
  pollPlexPin,
  postLogout,
  postLogoutAll,
  startPlexPin,
} from '../index';

function createJsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  });
}

const sampleUser = {
  id: 1,
  plexUserId: 'plex-123',
  authProvider: 'plex',
  subject: null,
  username: 'alice',
  email: 'alice@example.com',
  thumb: 'https://plex.tv/users/123/avatar',
  role: 'admin' as const,
};

describe('frontend API client', () => {
  it('fetchHealth parses health payload with same-origin credentials', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        status: 'ok',
        service: 'homelobby',
        version: '0.1.0',
        timestamp: '2026-12-14T00:00:00.000Z',
      }),
    );

    const result = await fetchHealth(mockFetch);

    expect(result.status).toBe('ok');
    expect(result.version).toBe('0.1.0');
    expect(mockFetch).toHaveBeenCalledWith('/api/health', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchAuthMe parses authenticated and unauthenticated payloads', async () => {
    const authFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        authenticated: true,
        user: sampleUser,
        csrfToken: 'csrf-abc',
      }),
    );

    const authenticated = await fetchAuthMe(authFetch);
    expect(authenticated).toEqual({
      authenticated: true,
      user: sampleUser,
      csrfToken: 'csrf-abc',
      mfaSetupRequired: false,
    });
    expect(authFetch).toHaveBeenCalledWith('/api/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
    });

    const unauthFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        authenticated: false,
        user: null,
      }),
    );

    const unauthenticated = await fetchAuthMe(unauthFetch);
    expect(unauthenticated).toEqual({
      authenticated: false,
      user: null,
    });
  });

  it('startPlexPin posts to /api/auth/plex/pin and validates response', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        pinId: 42,
        code: 'ABCD',
        authUrl: 'https://app.plex.tv/auth#?code=ABCD',
      }),
    );

    const pin = await startPlexPin(mockFetch);

    expect(pin).toEqual({
      pinId: 42,
      code: 'ABCD',
      authUrl: 'https://app.plex.tv/auth#?code=ABCD',
    });
    expect(mockFetch).toHaveBeenCalledWith('/api/auth/plex/pin', {
      method: 'POST',
      credentials: 'same-origin',
    });

    const forwardFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        pinId: 43,
        code: 'EFGH',
        authUrl: 'https://app.plex.tv/auth#?code=EFGH&forwardUrl=https%3A%2F%2Fhome.example%2F',
      }),
    );
    await startPlexPin({ forwardUrl: 'https://home.example/' }, forwardFetch);
    expect(forwardFetch).toHaveBeenCalledWith('/api/auth/plex/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forwardUrl: 'https://home.example/' }),
      credentials: 'same-origin',
    });
  });

  it('pollPlexPin handles pending, authenticated, and 403 ApiError', async () => {
    const pendingFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ status: 'pending' }),
    );
    const pending = await pollPlexPin(42, pendingFetch);
    expect(pending).toEqual({ status: 'pending' });
    expect(pendingFetch).toHaveBeenCalledWith('/api/auth/plex/poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinId: 42 }),
      credentials: 'same-origin',
    });

    const authedFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        status: 'authenticated',
        user: sampleUser,
        csrfToken: 'csrf-xyz',
      }),
    );
    const authed = await pollPlexPin(42, authedFetch);
    expect(authed).toEqual({
      status: 'authenticated',
      user: sampleUser,
      csrfToken: 'csrf-xyz',
    });

    const deniedFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({ error: 'Access denied for non-member' }, 403, 'Forbidden'),
    );
    await expect(pollPlexPin(42, deniedFetch)).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      message: 'Access denied for non-member',
    });

    try {
      await pollPlexPin(42, deniedFetch);
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
    }
  });

  it('postLogout and postLogoutAll send X-CSRF-Token and same-origin credentials', async () => {
    const logoutFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    await postLogout('csrf-token-1', logoutFetch);

    expect(logoutFetch).toHaveBeenCalledWith('/api/auth/logout', {
      method: 'POST',
      headers: { 'X-CSRF-Token': 'csrf-token-1' },
      credentials: 'same-origin',
    });

    const logoutAllFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 204 }));
    await postLogoutAll('csrf-token-2', logoutAllFetch);

    expect(logoutAllFetch).toHaveBeenCalledWith('/api/auth/logout-all', {
      method: 'POST',
      headers: { 'X-CSRF-Token': 'csrf-token-2' },
      credentials: 'same-origin',
    });
  });

  it('falls back to HTTP status when error response has no JSON body', async () => {
    const errorFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Internal failure', { status: 500, statusText: 'Server Error' }));

    await expect(postLogout('csrf-token-3', errorFetch)).rejects.toMatchObject({
      name: 'ApiError',
      status: 500,
      message: '500 Server Error',
    });
  });
});

describe('generic auth api', () => {
  it('fetches providers, starts, completes and posts credentials with validated shapes', async () => {
    const json = (body: unknown): typeof fetch =>
      (async () =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
    const { fetchAuthProviders, startAuth, completeAuth, signInWithCredentials } = await import('../api');

    const providers = await fetchAuthProviders(
      json({ providers: [{ id: 'plex', label: 'Plex', kind: 'redirect' }] }),
    );
    expect(providers.providers[0]?.id).toBe('plex');

    const started = await startAuth(
      'plex',
      { forwardUrl: 'https://home.example/' },
      json({ clientRef: '1', authUrl: 'https://app.plex.tv/auth', pinId: 1 }),
    );
    expect(started.clientRef).toBe('1');

    const pending = await completeAuth('plex', '1', json({ status: 'pending' }));
    expect(pending.status).toBe('pending');

    const calls: string[] = [];
    const capture = (async (url: RequestInfo | URL) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ status: 'pending' }), { status: 200 });
    }) as typeof fetch;
    await signInWithCredentials('jelly fin', 'a', 'b', capture);
    expect(calls[0]).toBe('/api/auth/jelly%20fin/credentials');
  });
});
