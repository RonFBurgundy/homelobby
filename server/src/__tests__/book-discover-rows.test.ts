import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { createBookDiscoverClient } from '../providers/index.js';

const ROW_KEYS = ['trending', 'new_releases', 'scifi_fantasy', 'mystery_thriller'] as const;
type RowKey = (typeof ROW_KEYS)[number];
type RowMode = 'ok' | 'http-408' | 'gql-errors' | 'hang' | 'no-data';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setup(
  modes: Partial<Record<RowKey, RowMode>>,
  extra: { audiobooksFail?: boolean; now?: () => number; token?: string } = {},
) {
  const queries: string[] = [];
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (!url.includes('api.hardcover.app')) {
      return json({ works: [{ key: '/works/OL1W', title: 'Foundation' }] });
    }
    const body = typeof init?.body === 'string' ? init.body : '';
    if (body.includes('reading_format_id')) {
      return extra.audiobooksFail ? json({ error: 'Request timeout' }, 408) : json({ data: {} });
    }
    queries.push(body);
    const keys = ROW_KEYS.filter((key) => body.includes(`${key}: books(`));
    if (keys.length !== 1) return json({ error: 'Request timeout' }, 408);
    const key = keys[0] as RowKey;
    const mode = modes[key] ?? 'ok';
    if (mode === 'no-data') return json({});
    if (mode === 'http-408') return json({ error: 'Request timeout' }, 408);
    if (mode === 'gql-errors') return json({ errors: [{ message: 'boom' }] });
    if (mode === 'hang') {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener('abort', () => reject(signal.reason as Error));
      });
    }
    return json({ data: { [key]: [{ id: key, title: `Book ${key}` }] } });
  });
  const warn = vi.fn();
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    HARDCOVER_API_TOKEN: extra.token ?? 'hc-secret-token',
  });
  const client = createBookDiscoverClient({
    config,
    fetchImpl: fetchMock,
    logger: { warn },
    ...(extra.now ? { now: extra.now } : {}),
  });
  return { client, queries, warn, fetchMock };
}

describe('Hardcover book discover rows are fetched independently', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends one query per row and filters genres on cached_tags', async () => {
    const { client, queries } = setup({});
    const res = await client.getDiscoverRows();

    expect(res.provider).toBe('hardcover');
    expect(res.rows.map((r) => r.key)).toEqual([...ROW_KEYS]);
    expect(queries).toHaveLength(4);
    const all = queries.join('\n');
    expect(all).not.toContain('taggings');
    for (const genre of ['Science Fiction', 'Fantasy', 'Mystery', 'Thriller']) {
      expect(all).toContain(`_contains: { Genre: [{ tag: \\"${genre}\\" }] }`);
    }
  });

  it.each<RowMode>(['http-408', 'gql-errors', 'no-data'])(
    'drops only the failed row on %s and warns once',
    async (mode) => {
      const { client, warn } = setup({ scifi_fantasy: mode });
      const res = await client.getDiscoverRows();

      expect(res.provider).toBe('hardcover');
      expect(res.rows.map((r) => r.key)).toEqual([
        'trending',
        'new_releases',
        'mystery_thriller',
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatchObject({ rowKey: 'scifi_fantasy' });
      expect(JSON.stringify(warn.mock.calls)).not.toContain('hc-secret-token');
    },
  );

  it('gives each row its own 8 s timeout and keeps the rows that answered', async () => {
    const timeouts: number[] = [];
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      timeouts.push(ms);
      return realTimeout(20);
    });
    const { client, warn } = setup({ mystery_thriller: 'hang' });
    const res = await client.getDiscoverRows();

    expect(res.provider).toBe('hardcover');
    expect(res.rows.map((r) => r.key)).toEqual(['trending', 'new_releases', 'scifi_fantasy']);
    // Four book rows and the audiobook query, each with a separate signal.
    expect(timeouts).toEqual([8000, 8000, 8000, 8000, 8000]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('falls back to Open Library only when every row fails', async () => {
    const { client, warn } = setup({
      trending: 'http-408',
      new_releases: 'http-408',
      scifi_fantasy: 'gql-errors',
      mystery_thriller: 'http-408',
    });
    const res = await client.getDiscoverRows();

    expect(res.provider).toBe('openlibrary');
    expect(res.rows.length).toBeGreaterThan(0);
    // One per failed row, then one for the fallback.
    expect(warn).toHaveBeenCalledTimes(5);
  });
});

describe('Hardcover book discover cache lifetime', () => {
  const MINUTE = 60_000;

  function clock() {
    let ms = Date.UTC(2026, 5, 1);
    return {
      now: () => ms,
      advance: (by: number) => {
        ms += by;
      },
    };
  }

  it('refetches a response with a failed row after 2 minutes', async () => {
    const time = clock();
    const modes: Partial<Record<RowKey, RowMode>> = { scifi_fantasy: 'http-408' };
    const { client, fetchMock } = setup(modes, { now: time.now });

    const first = await client.getDiscoverRows();
    const calls = fetchMock.mock.calls.length;
    delete modes.scifi_fantasy;

    time.advance(2 * MINUTE - 1);
    expect(await client.getDiscoverRows()).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(calls);

    time.advance(1);
    const second = await client.getDiscoverRows();
    expect(second.rows.map((r) => r.key)).toEqual([...ROW_KEYS]);
  });

  it('treats a row with neither data nor errors as partial', async () => {
    const time = clock();
    const { client, fetchMock } = setup({ trending: 'no-data' }, { now: time.now });

    await client.getDiscoverRows();
    const calls = fetchMock.mock.calls.length;
    time.advance(2 * MINUTE);
    await client.getDiscoverRows();
    expect(fetchMock).toHaveBeenCalledTimes(calls * 2);
  });

  it('shares one load between concurrent calls on a cache miss', async () => {
    const { client, fetchMock } = setup({});

    const [a, b] = await Promise.all([client.getDiscoverRows(), client.getDiscoverRows()]);

    expect(b).toBe(a);
    // Four book rows and the audiobook query, once.
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it.each([
    ['a full success', {}],
    ['Open Library with no Hardcover token', { token: '' }],
  ])('keeps %s for 30 minutes', async (_name, extra) => {
    const time = clock();
    const { client, fetchMock } = setup({}, { ...extra, now: time.now });

    await client.getDiscoverRows();
    const calls = fetchMock.mock.calls.length;

    time.advance(30 * MINUTE - 1);
    await client.getDiscoverRows();
    expect(fetchMock).toHaveBeenCalledTimes(calls);

    time.advance(1);
    await client.getDiscoverRows();
    expect(fetchMock).toHaveBeenCalledTimes(calls * 2);
  });

  it.each([
    ['a failed audiobook query', {}, { audiobooksFail: true }],
    [
      'the Open Library fallback',
      {
        trending: 'http-408',
        new_releases: 'http-408',
        scifi_fantasy: 'http-408',
        mystery_thriller: 'http-408',
      },
      {},
    ],
  ] as const)('keeps %s for only 2 minutes', async (_name, modes, extra) => {
    const time = clock();
    const { client, fetchMock } = setup(modes, { ...extra, now: time.now });

    await client.getDiscoverRows();
    const calls = fetchMock.mock.calls.length;

    time.advance(2 * MINUTE - 1);
    await client.getDiscoverRows();
    expect(fetchMock).toHaveBeenCalledTimes(calls);

    time.advance(1);
    await client.getDiscoverRows();
    expect(fetchMock).toHaveBeenCalledTimes(calls * 2);
  });
});
