import {
  MUSIC_MIX_MAX_COUNT,
  MusicMixTypeSchema,
  type AuthUser,
  type CreateMusicMixRequest,
  type MusicMix,
  type MusicMixesResponse,
  type MusicMixGenerateResponse,
  type MusicMixPreviewResponse,
  type MusicMixResult,
  type MusicMixResultResponse,
  type MusicMixTrack,
  type UpdateMusicMixRequest,
} from '@homelobby/shared';
import { TrackseerrHttpError } from './errors.js';
import { asStr } from './normalize/common.js';
import type { TrackseerrContext } from './transport.js';

// --- Tailored mixes (per-user, scoped upstream by X-Api-User) ---

function mixNum(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function normalizeMix(raw: Record<string, unknown>): MusicMix | null {
  const id = raw['id'];
  const idStr = typeof id === 'string' || typeof id === 'number' ? String(id) : '';
  const mixType = MusicMixTypeSchema.safeParse(raw['mix_type']);
  if (idStr.length === 0 || !mixType.success) {
    return null;
  }
  const genres = Array.isArray(raw['excluded_genres'])
    ? raw['excluded_genres'].filter((g): g is string => typeof g === 'string')
    : [];
  return {
    id: idStr,
    mixType: mixType.data,
    name: typeof raw['name'] === 'string' ? raw['name'] : '',
    seedArtist: asStr(raw['seed_artist']),
    trackCount: Math.trunc(mixNum(raw['track_count'], 30)),
    discoveryRatio: mixNum(raw['discovery_ratio'], 0.7),
    seedWindowDays: Math.trunc(mixNum(raw['seed_window_days'], 14)),
    excludedGenres: genres,
    autoAcquireMissing: raw['auto_acquire_missing'] === true,
    maxWeeklyAcquisitions: Math.trunc(mixNum(raw['max_weekly_acquisitions'], 0)),
    enabled: raw['enabled'] !== false,
    lastGeneratedAt: asStr(raw['last_generated_at']),
  };
}

function normalizeMixTrack(raw: Record<string, unknown>): MusicMixTrack {
  return {
    artist: typeof raw['artist'] === 'string' ? raw['artist'] : '',
    title: typeof raw['title'] === 'string' ? raw['title'] : '',
    album: asStr(raw['album']),
    origin: typeof raw['origin'] === 'string' ? raw['origin'] : '',
    status: asStr(raw['status']),
  };
}

function normalizeMixTracks(raw: unknown): MusicMixTrack[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter((t): t is Record<string, unknown> => typeof t === 'object' && t !== null)
    .map(normalizeMixTrack);
}

function normalizeMixResult(raw: Record<string, unknown>, mixId: string): MusicMixResult {
  const quota = raw['quota_remaining'];
  return {
    mixId: raw['mix_id'] !== undefined && raw['mix_id'] !== null ? String(raw['mix_id']) : mixId,
    generatedAt: asStr(raw['generated_at']),
    total: Math.trunc(mixNum(raw['total'], 0)),
    available: Math.trunc(mixNum(raw['available'], 0)),
    missing: Math.trunc(mixNum(raw['missing'], 0)),
    acquisitionsQueued: Math.trunc(mixNum(raw['acquisitions_queued'], 0)),
    quotaRemaining: typeof quota === 'number' && Number.isFinite(quota) ? Math.trunc(quota) : null,
    synced: raw['synced'] === true,
    syncError: asStr(raw['sync_error']),
    tracks: normalizeMixTracks(raw['tracks']),
  };
}

/** Explicit allow-list: never forwards user_id / quality_profile_id. */
function buildMixBody(
  input: CreateMusicMixRequest | UpdateMusicMixRequest,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (input.mixType !== undefined) body['mix_type'] = input.mixType;
  if (input.name !== undefined) body['name'] = input.name;
  if (input.seedArtist !== undefined) body['seed_artist'] = input.seedArtist;
  if (input.trackCount !== undefined) body['track_count'] = input.trackCount;
  if (input.discoveryRatio !== undefined) body['discovery_ratio'] = input.discoveryRatio;
  if (input.seedWindowDays !== undefined) body['seed_window_days'] = input.seedWindowDays;
  if (input.excludedGenres !== undefined) body['excluded_genres'] = input.excludedGenres;
  if (input.autoAcquireMissing !== undefined) {
    body['auto_acquire_missing'] = input.autoAcquireMissing;
  }
  if (input.maxWeeklyAcquisitions !== undefined) {
    body['max_weekly_acquisitions'] = input.maxWeeklyAcquisitions;
  }
  if (input.enabled !== undefined) body['enabled'] = input.enabled;
  return body;
}

function mixPath(id: string, suffix = ''): string {
  return `/api/mixes/${encodeURIComponent(id)}${suffix}`;
}

function requireMix(raw: Record<string, unknown>): MusicMix {
  const mix = normalizeMix(raw);
  if (!mix) {
    throw new Error('TrackSeerr returned an invalid mix');
  }
  return mix;
}

export function createTrackseerrMixes(ctx: TrackseerrContext) {
  async function listMixes(user: AuthUser): Promise<MusicMixesResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, mixes: [], maxMixes: MUSIC_MIX_MAX_COUNT };
    }
    const payload = await ctx.requestJson<Record<string, unknown>[] | undefined>(
      ctx.resolveUser(user),
      '/api/mixes',
    );
    const mixes: MusicMix[] = [];
    for (const raw of Array.isArray(payload) ? payload : []) {
      const mix = typeof raw === 'object' && raw !== null ? normalizeMix(raw) : null;
      if (mix) {
        mixes.push(mix);
      }
    }
    return { configured: true, mixes, maxMixes: MUSIC_MIX_MAX_COUNT };
  }

  async function createMix(user: AuthUser, input: CreateMusicMixRequest): Promise<MusicMix> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const created = await ctx.requestJson<Record<string, unknown>>(
      ctx.resolveUser(user),
      '/api/mixes',
      {
        method: 'POST',
        body: buildMixBody(input),
      },
    );
    return requireMix(created);
  }

  async function updateMix(
    user: AuthUser,
    id: string,
    input: UpdateMusicMixRequest,
  ): Promise<MusicMix> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const updated = await ctx.requestJson<Record<string, unknown>>(
      ctx.resolveUser(user),
      mixPath(id),
      {
        method: 'PUT',
        body: buildMixBody(input),
      },
    );
    return requireMix(updated);
  }

  async function deleteMix(user: AuthUser, id: string): Promise<void> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    await ctx.requestJson<unknown>(ctx.resolveUser(user), mixPath(id), { method: 'DELETE' });
  }

  async function previewMix(user: AuthUser, id: string): Promise<MusicMixPreviewResponse> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const payload = await ctx.requestJson<Record<string, unknown>>(
      ctx.resolveUser(user),
      mixPath(id, '/preview'),
      { method: 'POST' },
    );
    return { tracks: normalizeMixTracks(payload?.['tracks']) };
  }

  async function generateMix(user: AuthUser, id: string): Promise<MusicMixGenerateResponse> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    await ctx.requestJson<unknown>(ctx.resolveUser(user), mixPath(id, '/generate'), {
      method: 'POST',
    });
    return { status: 'queued' };
  }

  async function getMixResult(user: AuthUser, id: string): Promise<MusicMixResultResponse> {
    if (ctx.isConfigured && ctx.isUnlinked(user)) {
      return { result: null };
    }
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    try {
      const raw = await ctx.requestJson<Record<string, unknown>>(
        ctx.resolveUser(user),
        mixPath(id, '/result'),
      );
      return { result: normalizeMixResult(raw ?? {}, id) };
    } catch (err) {
      if (err instanceof TrackseerrHttpError && err.status === 404) {
        return { result: null };
      }
      throw err;
    }
  }

  return {
    listMixes,
    createMix,
    updateMix,
    deleteMix,
    previewMix,
    generateMix,
    getMixResult,
  };
}
