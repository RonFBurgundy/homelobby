import { describe, expect, it, vi } from 'vitest';
import { createDefaultIntegrationRegistry } from '../integrations/index.js';

const BASE = 'http://typed.example.test';

interface Case {
  readonly slug: string;
  readonly values: Record<string, string>;
  readonly goodBody: unknown;
  readonly pathPart: string;
  readonly header: readonly [string, string];
}

const CASES: readonly Case[] = [
  { slug: 'seerr', values: { SEERR_API_KEY: 'k1' }, goodBody: { results: [] }, pathPart: '/api/v1/user', header: ['x-api-key', 'k1'] },
  { slug: 'audiobookshelf', values: { AUDIOBOOKSHELF_API_KEY: 'k2' }, goodBody: { libraries: [] }, pathPart: '/api/libraries', header: ['authorization', 'Bearer k2'] },
  { slug: 'ombi', values: { OMBI_API_KEY: 'k3' }, goodBody: [], pathPart: '/api/v1/Identity/Users', header: ['apikey', 'k3'] },
  { slug: 'komga', values: { KOMGA_API_KEY: 'k4' }, goodBody: [], pathPart: '/api/v1/libraries', header: ['x-api-key', 'k4'] },
  { slug: 'kavita', values: { KAVITA_API_KEY: 'k5' }, goodBody: [], pathPart: '/api/Library/libraries', header: ['x-api-key', 'k5'] },
  { slug: 'audiobookrequest', values: { AUDIOBOOKREQUEST_API_KEY: 'k6' }, goodBody: [], pathPart: '/api/requests/manual', header: ['authorization', 'Bearer k6'] },
  { slug: 'jellystat', values: { JELLYSTAT_API_KEY: 'k7' }, goodBody: { results: [] }, pathPart: '/History/Activity', header: ['x-api-token', 'k7'] },
];

function adapter(slug: string) {
  const fn = createDefaultIntegrationRegistry().list().find((d) => d.slug === slug)?.testConnection;
  if (!fn) throw new Error(`no adapter for ${slug}`);
  return fn;
}

describe('built-in connection test adapters', () => {
  it.each(CASES)('$slug sends the typed key to the typed host and maps answers', async (c) => {
    const test = adapter(c.slug);
    const run = (answer: () => Response) => {
      const fetchImpl = vi.fn<typeof fetch>(async () => answer());
      return { fetchImpl, verdict: test({ baseUrl: BASE, values: c.values, fetchImpl, timeoutMs: 1000 }) };
    };
    const good = run(() => Response.json(c.goodBody));
    expect(await good.verdict).toBe('ok');
    const [url, init] = good.fetchImpl.mock.calls[0] ?? [];
    expect(String(url).startsWith(`${BASE}${c.pathPart}`)).toBe(true);
    expect(new Headers(init?.headers).get(c.header[0])).toBe(c.header[1]);
    expect(init?.redirect).toBe('manual');
    expect(await run(() => new Response('', { status: 401 })).verdict).toBe('auth_failed');
    expect(await run(() => Response.json('not the expected shape')).verdict).toBe('unexpected_response');
    expect(await run(() => new Response('', { status: 302 })).verdict).toBe('unexpected_response');
  });

  it('tautulli reads the apikey from the query and treats an apikey error result as auth_failed', async () => {
    const test = adapter('tautulli');
    const answer = (body: unknown, status = 200) =>
      vi.fn<typeof fetch>(async () => Response.json(body, { status }));
    const input = (fetchImpl: typeof fetch) => ({
      baseUrl: BASE,
      values: { TAUTULLI_API_KEY: 'k8' },
      fetchImpl,
      timeoutMs: 1000,
    });
    const ok = answer({ response: { result: 'success', data: {} } });
    expect(await test(input(ok))).toBe('ok');
    expect(String(ok.mock.calls[0]?.[0])).toContain('apikey=k8');
    expect(await test(input(answer({ response: { result: 'error', message: 'Invalid apikey' } })))).toBe('auth_failed');
    expect(await test(input(answer({ response: { result: 'error', message: 'Other' } })))).toBe('unexpected_response');
    expect(await test(input(answer({}, 401)))).toBe('auth_failed');
    expect(await test(input(answer({ nope: 1 })))).toBe('unexpected_response');
  });
});
