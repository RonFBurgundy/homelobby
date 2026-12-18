import { describe, expect, it, vi } from 'vitest';
import type { FavoriteArtistsResponse } from '@homelobby/shared';
import {
  fetchArtistSuggestions,
  fetchFavoriteArtists,
  saveFavoriteArtists,
  skipMusicOnboarding,
} from '../accountApi';

const sample: FavoriteArtistsResponse = {
  configured: true,
  accountLinked: true,
  artists: [{ name: 'Radiohead', deezerId: '399', imageUrl: 'https://img/r.jpg', rating: 5 }],
  onboardingDone: false,
  shareRatings: false,
  ratingServers: [],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockFetch(body: unknown, status = 200): ReturnType<typeof vi.fn> {
  return vi.fn().mockResolvedValue(json(body, status));
}

function call(fn: ReturnType<typeof vi.fn>): { url: string; init: RequestInit } {
  const [url, init] = fn.mock.calls[0] as [string, RequestInit];
  return { url, init };
}

describe('favorite artists api', () => {
  it('fetchFavoriteArtists GETs and parses', async () => {
    const f = mockFetch(sample);
    const res = await fetchFavoriteArtists(f as unknown as typeof fetch);
    const { url, init } = call(f);
    expect(url).toBe('/api/account/music/favorite-artists');
    expect(init.method).toBe('GET');
    expect(res.artists[0]?.name).toBe('Radiohead');
  });

  it('saveFavoriteArtists PUTs body with CSRF', async () => {
    const f = mockFetch(sample);
    const update = { artists: [{ name: 'Radiohead', rating: 5 }] };
    await saveFavoriteArtists(update, 'tok', f as unknown as typeof fetch);
    const { url, init } = call(f);
    expect(url).toBe('/api/account/music/favorite-artists');
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok');
    expect(JSON.parse(String(init.body))).toEqual(update);
  });

  it('skipMusicOnboarding POSTs with CSRF', async () => {
    const f = mockFetch(sample);
    await skipMusicOnboarding('tok', f as unknown as typeof fetch);
    const { url, init } = call(f);
    expect(url).toBe('/api/account/music/onboarding/skip');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok');
  });

  it('fetchArtistSuggestions sends q and at most 10 seed params', async () => {
    const f = mockFetch({ items: [{ name: 'A', deezerId: '1', imageUrl: '' }] });
    const seeds = Array.from({ length: 12 }, (_, i) => `Artist ${i}`);
    await fetchArtistSuggestions({ q: ' mu ', seeds }, f as unknown as typeof fetch);
    const { url, init } = call(f);
    expect(init.method).toBe('GET');
    const params = new URL(url, 'http://x').searchParams;
    expect(params.get('q')).toBe('mu');
    expect(params.getAll('seed')).toEqual(seeds.slice(0, 10));
  });

  it('fetchArtistSuggestions with no params has no query string', async () => {
    const f = mockFetch({ items: [] });
    await fetchArtistSuggestions({}, f as unknown as typeof fetch);
    expect(call(f).url).toBe('/api/account/music/favorite-artists/suggestions');
  });

  it('rejects when the response fails schema validation', async () => {
    const f = mockFetch({ configured: true });
    await expect(fetchFavoriteArtists(f as unknown as typeof fetch)).rejects.toThrow();
  });
});
