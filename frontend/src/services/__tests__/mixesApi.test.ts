import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import {
  createMusicMix,
  deleteMusicMix,
  fetchMusicMixResult,
  fetchMusicMixes,
  generateMusicMix,
  mixErrorCode,
  previewMusicMix,
  updateMusicMix,
} from '../mixesApi';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const mix = {
  id: 'm/1',
  mixType: 'discover_weekly',
  name: 'Weekly',
  seedArtist: null,
  trackCount: 30,
  discoveryRatio: 0.7,
  seedWindowDays: 14,
  excludedGenres: [],
  autoAcquireMissing: false,
  maxWeeklyAcquisitions: 10,
  enabled: true,
  lastGeneratedAt: null,
};

function callOf(fetchImpl: ReturnType<typeof vi.fn>): { url: string; init: RequestInit } {
  const call = fetchImpl.mock.calls[0] as [string, RequestInit];
  return { url: call[0], init: call[1] };
}

describe('mixesApi', () => {
  it('lists mixes with GET', async () => {
    const f = vi.fn().mockResolvedValue(json({ configured: true, mixes: [mix], maxMixes: 10 }));
    const res = await fetchMusicMixes(f as unknown as typeof fetch);
    expect(res.mixes).toHaveLength(1);
    const { url, init } = callOf(f);
    expect(url).toBe('/api/requests/music/mixes');
    expect(init.method).toBe('GET');
  });

  it('creates with POST, CSRF header and JSON body', async () => {
    const f = vi.fn().mockResolvedValue(json(mix, 201));
    await createMusicMix(
      {
        mixType: 'discover_weekly',
        trackCount: 30,
        discoveryRatio: 0.7,
        seedWindowDays: 14,
        excludedGenres: [],
        autoAcquireMissing: false,
        maxWeeklyAcquisitions: 10,
        enabled: true,
      },
      'tok',
      f as unknown as typeof fetch,
    );
    const { url, init } = callOf(f);
    expect(url).toBe('/api/requests/music/mixes');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok');
    expect(JSON.parse(String(init.body))).toMatchObject({ mixType: 'discover_weekly' });
  });

  it('updates with PUT and encodes the id', async () => {
    const f = vi.fn().mockResolvedValue(json(mix));
    await updateMusicMix('m/1', { name: 'X' }, 'tok', f as unknown as typeof fetch);
    const { url, init } = callOf(f);
    expect(url).toBe('/api/requests/music/mixes/m%2F1');
    expect(init.method).toBe('PUT');
    expect(init.body).toBe('{"name":"X"}');
  });

  it('deletes with DELETE and accepts an empty 204', async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await expect(deleteMusicMix('m/1', 'tok', f as unknown as typeof fetch)).resolves.toBeUndefined();
    const { url, init } = callOf(f);
    expect(url).toBe('/api/requests/music/mixes/m%2F1');
    expect(init.method).toBe('DELETE');
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok');
  });

  it('previews and generates with POST + CSRF', async () => {
    const p = vi.fn().mockResolvedValue(json({ tracks: [] }));
    await previewMusicMix('a', 'tok', p as unknown as typeof fetch);
    expect(callOf(p).url).toBe('/api/requests/music/mixes/a/preview');
    expect(callOf(p).init.method).toBe('POST');

    const g = vi.fn().mockResolvedValue(json({ status: 'queued' }, 202));
    const res = await generateMusicMix('a', 'tok', g as unknown as typeof fetch);
    expect(res.status).toBe('queued');
    expect(callOf(g).url).toBe('/api/requests/music/mixes/a/generate');
    expect((callOf(g).init.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok');
  });

  it('fetches a null result', async () => {
    const f = vi.fn().mockResolvedValue(json({ result: null }));
    const res = await fetchMusicMixResult('a', f as unknown as typeof fetch);
    expect(res.result).toBeNull();
    expect(callOf(f).url).toBe('/api/requests/music/mixes/a/result');
  });

  it('mixErrorCode reads the code from a 409 body and ignores plain 502s', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ error: 'nope', code: 'insufficient_history' }, 409))
      .mockResolvedValueOnce(json({ error: 'Unable to reach TrackSeerr' }, 502));
    const e1: unknown = await generateMusicMix('a', 't', f as unknown as typeof fetch).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(ApiError);
    expect(mixErrorCode(e1)).toBe('insufficient_history');
    const e2: unknown = await generateMusicMix('a', 't', f as unknown as typeof fetch).catch((e: unknown) => e);
    expect(mixErrorCode(e2)).toBeNull();
    expect(mixErrorCode(new Error('x'))).toBeNull();
  });
});
