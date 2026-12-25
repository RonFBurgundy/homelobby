import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { UpstreamError, createUpstreamClient } from '../upstreamClient.js';

type Seen = { url: string; init: RequestInit };

function harness(
  respond: (url: string) => Response | Promise<Response>,
  extra: Partial<Parameters<typeof createUpstreamClient>[0]> = {},
) {
  const seen: Seen[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    return respond(String(url));
  }) as typeof fetch;
  const client = createUpstreamClient({
    label: 'Fake',
    baseUrl: 'http://fake.local:1234/base',
    isConfigured: () => true,
    defaultTimeoutMs: 5000,
    fetchImpl,
    ...extra,
  });
  return { client, seen };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const Schema = z.object({ ok: z.boolean() });

describe('createUpstreamClient', () => {
  it('builds the URL with query and sends auth headers, json body and manual redirects', async () => {
    const { client, seen } = harness(() => json({ ok: true }), { authHeaders: () => ({ 'X-Key': 'secret' }) });
    await client.call('POST', '/api/x', { query: { a: '1 2' }, body: { n: 1 }, headers: { UserName: 'bob' } });
    const first = seen[0]!;
    expect(first.url).toBe('http://fake.local:1234/base/api/x?a=1+2');
    expect(first.init.method).toBe('POST');
    expect(first.init.redirect).toBe('manual');
    expect(first.init.body).toBe('{"n":1}');
    expect(first.init.headers).toEqual({
      Accept: 'application/json',
      'X-Key': 'secret',
      UserName: 'bob',
      'Content-Type': 'application/json',
    });
  });

  it('puts auth in the query when configured and skips it with skipAuth', async () => {
    const { client, seen } = harness(() => json({ ok: true }), {
      authQuery: () => ({ apiKey: 'k' }),
      authHeaders: () => ({ 'X-Key': 'secret' }),
    });
    await client.call('GET', '/a', { query: { q: 'v' } });
    await client.call('GET', '/b', { skipAuth: true });
    expect(seen[0]!.url).toBe('http://fake.local:1234/base/a?q=v&apiKey=k');
    expect(seen[0]!.init.headers).toMatchObject({ 'X-Key': 'secret' });
    expect(seen[1]!.url).toBe('http://fake.local:1234/base/b');
    expect(seen[1]!.init.headers).toEqual({ Accept: 'application/json' });
  });

  it('refuses when not configured', async () => {
    const { client, seen } = harness(() => json({}), { isConfigured: () => false });
    await expect(client.call('GET', '/a')).rejects.toThrow('Fake is not configured');
    expect(seen).toHaveLength(0);
  });

  it('never leaks the URL or credentials from a network failure', async () => {
    const { client } = harness(
      () => {
        throw new TypeError('fetch failed for http://fake.local:1234/base/a?apiKey=hunter2');
      },
      { authQuery: () => ({ apiKey: 'hunter2' }) },
    );
    const err = await client.call('GET', '/a').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as Error).message).toBe('Fake request failed (TypeError)');
    expect((err as Error).message).not.toMatch(/fake\.local|hunter2/);
  });

  it('maps HTTP errors, non-JSON and schema mismatch to fixed messages', async () => {
    const { client } = harness(() => json({}));
    const http = await client.readJson(new Response('boom http://x', { status: 500 }), Schema).catch((e: unknown) => e);
    expect(http).toMatchObject({ message: 'Fake returned HTTP 500', status: 500, integration: 'Fake' });
    await expect(client.readJsonOrThrow(new Response('<html>', { status: 200 }), Schema)).rejects.toThrow(
      'Fake returned a non-JSON response',
    );
    await expect(client.readJsonOrThrow(json({ nope: 1 }), Schema)).rejects.toThrow('Fake returned an unexpected payload');
    await expect(client.readJsonOrThrow(json({ ok: true }), Schema)).resolves.toEqual({ ok: true });
  });

  it('returns null for 404 only with allowNotFound', async () => {
    const { client } = harness(() => json({}));
    await expect(client.readJson(new Response('', { status: 404 }), Schema, { allowNotFound: true })).resolves.toBeNull();
    await expect(client.readJson(new Response('', { status: 404 }), Schema)).rejects.toThrow('Fake returned HTTP 404');
  });

  it('throws the provider error class from makeError', async () => {
    class FakeError extends UpstreamError {
      constructor(message: string, status: number | null = null) {
        super(message, status, 'Fake');
        this.name = 'FakeError';
      }
    }
    const { client } = harness(() => json({}), { makeError: (m, s) => new FakeError(m, s) });
    const err = await client.readJson(new Response('', { status: 503 }), Schema).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FakeError);
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as FakeError).status).toBe(503);
  });
});
