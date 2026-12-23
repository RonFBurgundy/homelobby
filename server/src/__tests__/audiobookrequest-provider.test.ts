import { describe, expect, it, vi } from 'vitest';
import {
  AudiobookRequestError,
  createAudiobookRequestClient,
} from '../providers/audiobookrequest.js';

const BASE = 'http://192.168.1.20:8000';
const KEY = 'abr-secret-key-123';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const BOOK = {
  asin: 'B08G9PRS1K',
  title: 'Project Hail Mary',
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  cover_image: 'https://m.media-amazon.com/images/I/51POf8gOyLL._SL500_.jpg',
  release_date: '2021-05-04T00:00:00Z',
  fulfilled: false,
  admin_note: 'internal note that must never leak',
  download_error: 'secret path /srv/x',
};

function setup(handler: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    return handler(url, init ?? {});
  });
  const client = createAudiobookRequestClient({ baseUrl: BASE, apiKey: KEY, fetchImpl });
  return { client, fetchImpl };
}

describe('AudioBookRequest provider', () => {
  it('is not configured without a URL or a key and never calls out', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const noUrl = createAudiobookRequestClient({ baseUrl: '', apiKey: KEY, fetchImpl });
    const noKey = createAudiobookRequestClient({ baseUrl: BASE, apiKey: '', fetchImpl });
    expect(noUrl.isConfigured).toBe(false);
    expect(noKey.isConfigured).toBe(false);
    await expect(noUrl.search('x')).rejects.toBeInstanceOf(AudiobookRequestError);
    expect(await noKey.health()).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('search sends the bearer key, pages from 0, refuses redirects and maps only whitelisted fields', async () => {
    const { client, fetchImpl } = setup((url) => {
      expect(url.pathname).toBe('/api/search');
      expect(url.searchParams.get('q')).toBe('hail mary');
      expect(url.searchParams.get('page')).toBe('2');
      return json([{ book: BOOK, requests: [{ user_username: 'someone' }], username: 'root' }]);
    });
    const results = await client.search('hail mary', 2);
    expect(results).toEqual([
      {
        externalId: 'B08G9PRS1K',
        title: 'Project Hail Mary',
        authors: ['Andy Weir'],
        publishYear: 2021,
        isbn: null,
        coverUrl: BOOK.cover_image,
        provider: 'audiobookrequest',
      },
    ]);
    expect(JSON.stringify(results)).not.toContain('internal note');
    const init = fetchImpl.mock.calls[0]?.[1];
    expect(init?.redirect).toBe('manual');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe(`Bearer ${KEY}`);
  });

  it('createRequest maps 200/201 to created, 409 to already_requested and 404 to not_found', async () => {
    const statuses: Record<string, number> = { OK00000001: 200, NEW0000001: 201, DUP0000001: 409, NONE000001: 404 };
    const { client, fetchImpl } = setup((url) => {
      const asin = url.pathname.split('/').pop() ?? '';
      const status = statuses[asin] ?? 500;
      if (status === 409) return json({ detail: 'Book already requested' }, 409);
      if (status === 404) return json({ detail: 'Book not found' }, 404);
      return json({ book: { ...BOOK, asin }, requests: [], username: 'root' }, status);
    });
    expect(await client.createRequest('OK00000001')).toBe('created');
    expect(await client.createRequest('NEW0000001')).toBe('created');
    expect(await client.createRequest('DUP0000001')).toBe('already_requested');
    expect(await client.createRequest('NONE000001')).toBe('not_found');
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe('POST');
  });

  it('createRequest surfaces other failures without the key or URL', async () => {
    const { client } = setup(() => new Response(`boom ${KEY}`, { status: 500 }));
    const err = await client.createRequest('B0000000AA').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AudiobookRequestError);
    expect((err as AudiobookRequestError).status).toBe(500);
    expect((err as Error).message).not.toContain(KEY);
    expect((err as Error).message).not.toContain('192.168');
  });

  it('createManualRequest posts title and author and returns the manual list', async () => {
    const { client, fetchImpl } = setup((url, init) => {
      expect(url.pathname).toBe('/api/requests/manual');
      expect(JSON.parse(String(init.body))).toEqual({ title: 'Some Book', author: 'An Author', narrator: 'N' });
      return json(
        [{ id: 'uuid-1', title: 'Some Book', authors: ['An Author'], user_username: 'root', fulfilled: false, admin_note: 'x' }],
        201,
      );
    });
    const rows = await client.createManualRequest({ title: 'Some Book', author: 'An Author', narrator: 'N' });
    expect(rows).toEqual([{ id: 'uuid-1', title: 'Some Book', authors: ['An Author'], fulfilled: false }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('listRequests passes the filter and treats every row of the fulfilled filter as fulfilled', async () => {
    const { client } = setup((url) => {
      expect(url.pathname).toBe('/api/requests');
      return json([{ book: { ...BOOK, fulfilled: false }, requests: [] }]);
    });
    expect((await client.listRequests('fulfilled'))[0]?.fulfilled).toBe(true);
    expect((await client.listRequests('not_fulfilled'))[0]?.fulfilled).toBe(false);
  });

  it('listManualRequests parses the manual list', async () => {
    const { client } = setup(() => json([{ id: 'u1', title: 'T', authors: [], fulfilled: true }]));
    expect(await client.listManualRequests()).toEqual([{ id: 'u1', title: 'T', authors: [], fulfilled: true }]);
  });

  it('deleteRequest accepts 204 and 404 and rejects other statuses', async () => {
    let status = 204;
    const { client, fetchImpl } = setup(() => new Response(null, { status }));
    await expect(client.deleteRequest('B0000000AA')).resolves.toBeUndefined();
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe('DELETE');
    status = 404;
    await expect(client.deleteRequest('B0000000AA')).resolves.toBeUndefined();
    status = 500;
    await expect(client.deleteRequest('B0000000AA')).rejects.toBeInstanceOf(AudiobookRequestError);
  });

  it('setNote returns ok on 204, forbidden on 403, and truncates to the upstream limit', async () => {
    let status = 204;
    let seenNote = '';
    const { client } = setup((_url, init) => {
      seenNote = (JSON.parse(String(init.body)) as { note: string }).note;
      return new Response(null, { status });
    });
    expect(await client.setNote('B0000000AA', 'x'.repeat(5000))).toBe('ok');
    expect(seenNote).toHaveLength(2000);
    status = 403;
    expect(await client.setNote('B0000000AA', 'hi')).toBe('forbidden');
    status = 500;
    await expect(client.setNote('B0000000AA', 'hi')).rejects.toBeInstanceOf(AudiobookRequestError);
  });

  it('health is true on 200 and false on an error status or a network failure', async () => {
    let mode: 'ok' | 'down' | 'bad' = 'ok';
    const { client } = setup(() => {
      if (mode === 'down') throw new TypeError(`fetch failed ${BASE}`);
      return new Response(null, { status: mode === 'ok' ? 200 : 503 });
    });
    expect(await client.health()).toBe(true);
    mode = 'bad';
    expect(await client.health()).toBe(false);
    mode = 'down';
    expect(await client.health()).toBe(false);
  });

  it('rejects an unexpected payload instead of passing it through', async () => {
    const { client } = setup(() => json({ not: 'a list' }));
    await expect(client.search('x')).rejects.toThrow('unexpected payload');
  });
});
