import {
  TasteMapTimelineSchema,
  type AuthUser,
  DiscoverItemEventKind,
  HistoryImportBatchRequest,
  HistoryImportBatchResponse,
  HistoryImportProgress,
  HistoryImportStatus,
  StartHistoryImportRequest,
  StartHistoryImportResponse,
  TasteArtist,
  TasteFeedbackKind,
  TasteFeedbackRequest,
  TasteFeedbackResponse,
  TasteMap,
  type TasteMapTimeline,
  TasteMapWindow,
  TasteSettings,
} from '@homelobby/shared';
import { TrackseerrHttpError } from './errors.js';
import { asRec } from './normalize/common.js';
import type { TrackseerrContext } from './transport.js';

const HISTORY_JOB_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

function assertValidJobId(jobId: string): string {
  if (!HISTORY_JOB_ID_RE.test(jobId)) {
    throw new TrackseerrHttpError(400, 'Invalid history import job id');
  }
  return jobId;
}

function nonNegInt(val: unknown): number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0 ? val : 0;
}

function normalizeHistoryStatus(val: unknown): HistoryImportStatus {
  if (val === 'queued' || val === 'running' || val === 'completed' || val === 'failed') {
    return val;
  }
  return 'failed';
}

function normalizeHistoryProgress(raw: unknown, fallbackJobId: string): HistoryImportProgress {
  const rec = asRec(raw) ?? {};
  return {
    jobId: tasteString(rec['job_id'], 100) ?? fallbackJobId,
    parsed: nonNegInt(rec['parsed']),
    imported: nonNegInt(rec['imported']),
    duplicates: nonNegInt(rec['duplicates']),
    skippedShort: nonNegInt(rec['skipped_short']),
    sentToListenbrainz: nonNegInt(rec['sent_to_listenbrainz']),
    totalPlays: nonNegInt(rec['total_plays']),
    status: normalizeHistoryStatus(rec['status']),
    message: typeof rec['message'] === 'string' ? rec['message'] : null,
  };
}

function tasteString(val: unknown, max = 300): string | null {
  return typeof val === 'string' && val.trim().length > 0 && val.length <= max ? val : null;
}

function tasteNum(val: unknown): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : 0;
}

function tasteStringList(val: unknown): string[] {
  const out: string[] = [];
  for (const item of Array.isArray(val) ? val : []) {
    const name = tasteString(item);
    if (name !== null) out.push(name);
  }
  return out;
}

function tasteArtistList(val: unknown): TasteArtist[] {
  const out: TasteArtist[] = [];
  for (const item of Array.isArray(val) ? val : []) {
    const rec = asRec(item);
    const key = rec ? tasteString(rec['key']) : null;
    const name = rec ? tasteString(rec['name']) : null;
    if (key !== null && name !== null) out.push({ key, name });
  }
  return out;
}

function normalizeTasteSettings(raw: unknown): TasteSettings {
  const rec = asRec(raw) ?? {};
  return {
    likedGenres: tasteStringList(rec['liked_genres']),
    hiddenGenres: tasteStringList(rec['hidden_genres']),
    moreArtists: tasteArtistList(rec['more_artists']),
    hiddenArtists: tasteArtistList(rec['hidden_artists']),
    suggestedGenres: tasteStringList(rec['suggested_genres']),
  };
}

function normalizeTasteMap(raw: unknown): TasteMap {
  const rec = asRec(raw) ?? {};
  const genres: TasteMap['genres'] = [];
  for (const item of Array.isArray(rec['genres']) ? rec['genres'] : []) {
    const g = asRec(item);
    const name = g ? tasteString(g['name']) : null;
    if (!g || name === null) continue;
    genres.push({
      name,
      weight: tasteNum(g['weight']),
      x: tasteNum(g['x']),
      y: tasteNum(g['y']),
      radius: tasteNum(g['radius']),
      liked: g['liked'] === true,
    });
  }
  const artists: TasteMap['artists'] = [];
  for (const item of Array.isArray(rec['artists']) ? rec['artists'] : []) {
    const a = asRec(item);
    const key = a ? tasteString(a['key']) : null;
    const name = a ? tasteString(a['name']) : null;
    if (!a || key === null || name === null) continue;
    artists.push({
      key,
      name,
      genre: tasteString(a['genre']) ?? '',
      x: tasteNum(a['x']),
      y: tasteNum(a['y']),
      weight: tasteNum(a['weight']),
      owned: a['owned'] === true,
      liked: a['liked'] === true,
      reason: tasteString(a['reason'], 500),
      libraryArtistId: tasteString(a['library_artist_id'], 200),
      discoveryId: tasteString(a['discovery_id'], 200),
    });
  }
  const links: TasteMap['links'] = [];
  for (const item of Array.isArray(rec['links']) ? rec['links'] : []) {
    const l = asRec(item);
    const a = l ? tasteString(l['a']) : null;
    const b = l ? tasteString(l['b']) : null;
    if (!l || a === null || b === null) continue;
    links.push({ a, b, score: tasteNum(l['score']) });
  }
  const profileSource = tasteString(rec['profile_source'], 32);
  return {
    genres,
    artists,
    links,
    window: tasteString(rec['window'], 32) ?? '',
    builtAt: tasteString(rec['built_at'], 64) ?? '',
    status: rec['status'] === 'building' ? 'building' : 'ready',
    ...(profileSource !== null ? { profileSource } : {}),
    name: tasteString(rec['name']) ?? '',
    deezerId: tasteString(rec['deezer_id'], 100) ?? '',
    imageUrl: tasteString(rec['image_url'], 2000) ?? '',
  };
}

function normalizeWeightSeries(raw: unknown, maxLen: number): Record<string, number[]> {
  const rec = asRec(raw);
  if (!rec) return {};
  const out: Record<string, number[]> = {};
  for (const [key, val] of Object.entries(rec)) {
    if (!Array.isArray(val)) continue;
    const weights: number[] = [];
    for (const item of val) {
      if (weights.length >= maxLen) break;
      if (typeof item === 'number' && Number.isFinite(item)) {
        weights.push(Math.min(1, Math.max(0, item)));
      }
    }
    out[key] = weights;
  }
  return out;
}

function normalizeTasteMapTimeline(raw: unknown): TasteMapTimeline {
  const rec = asRec(raw) ?? {};
  const months: string[] = [];
  for (const m of Array.isArray(rec['months']) ? rec['months'] : []) {
    if (typeof m === 'string') months.push(m);
  }
  return TasteMapTimelineSchema.parse({
    months,
    genres: normalizeWeightSeries(rec['genres'], months.length),
    artists: normalizeWeightSeries(rec['artists'], months.length),
    builtAt: tasteString(rec['built_at'], 40),
    status: rec['status'] === 'building' ? 'building' : 'ready',
  });
}

function normalizeTasteFeedback(raw: unknown): TasteFeedbackResponse {
  const rec = asRec(raw) ?? {};
  const effect = asRec(rec['effect']) ?? {};
  const count = (val: unknown): number =>
    typeof val === 'number' && Number.isInteger(val) && val >= 0 ? val : 0;
  return {
    ...normalizeTasteSettings(raw),
    effect: {
      lifted: count(effect['lifted']),
      hidden: count(effect['hidden']),
      favouriteAdded: effect['favourite_added'] === true,
      favouritesFull: effect['favourites_full'] === true,
      ratingSentTo: tasteStringList(effect['rating_sent_to']),
    },
  };
}

export function createTrackseerrTaste(ctx: TrackseerrContext) {
  async function getTasteMap(user: AuthUser, window: TasteMapWindow): Promise<TasteMap> {
    const raw = await ctx.requestJson<unknown>(user, '/api/discovery/map', {
      searchParams: { window },
    });
    return normalizeTasteMap(raw);
  }

  async function getTasteMapTimeline(user: AuthUser): Promise<TasteMapTimeline> {
    const raw = await ctx.requestJson<unknown>(user, '/api/discovery/map/timeline');
    return normalizeTasteMapTimeline(raw);
  }

  async function getTasteSettings(user: AuthUser): Promise<TasteSettings> {
    return normalizeTasteSettings(await ctx.requestJson<unknown>(user, '/api/account/taste'));
  }

  async function putTasteGenres(
    user: AuthUser,
    liked: readonly string[],
    hidden: readonly string[],
  ): Promise<TasteSettings> {
    const raw = await ctx.requestJson<unknown>(user, '/api/account/taste/genres', {
      method: 'PUT',
      body: { liked, hidden },
    });
    return normalizeTasteSettings(raw);
  }

  async function postTasteFeedback(
    user: AuthUser,
    request: TasteFeedbackRequest,
  ): Promise<TasteFeedbackResponse> {
    const raw = await ctx.requestJson<unknown>(user, '/api/account/taste/feedback', {
      method: 'POST',
      body: { kind: request.kind, name: request.name },
    });
    return normalizeTasteFeedback(raw);
  }

  async function deleteTasteFeedback(
    user: AuthUser,
    kind: TasteFeedbackKind,
    key: string,
  ): Promise<TasteSettings> {
    const raw = await ctx.requestJson<unknown>(
      user,
      `/api/account/taste/feedback/${encodeURIComponent(kind)}/${encodeURIComponent(key)}`,
      { method: 'DELETE' },
    );
    return normalizeTasteSettings(raw);
  }

  async function postGemEvent(
    user: AuthUser,
    event: { readonly artist: string; readonly event: DiscoverItemEventKind },
  ): Promise<void> {
    await ctx.requestJson<unknown>(user, '/api/account/discovery/gem-events', {
      method: 'POST',
      body: { artist: event.artist, event: event.event },
    });
  }

  async function postDiscoverEvent(
    user: AuthUser,
    event: { readonly row: string; readonly artist: string; readonly event: DiscoverItemEventKind },
  ): Promise<void> {
    await ctx.requestJson<unknown>(user, '/api/account/discovery/events', {
      method: 'POST',
      body: { row: event.row, artist: event.artist, event: event.event },
    });
  }

  function isTasteAvailableFor(user: AuthUser): boolean {
    return ctx.isConfigured && !ctx.isUnlinked(user);
  }

  async function startHistoryImport(
    user: AuthUser,
    request: StartHistoryImportRequest,
  ): Promise<StartHistoryImportResponse> {
    const raw = await ctx.requestJson<unknown>(user, '/api/account/spotify-history/jobs', {
      method: 'POST',
      body: {
        service: request.format ?? 'spotify',
        send_to_listenbrainz: request.sendToListenbrainz ?? false,
        total_plays: request.totalPlays,
      },
    });
    const rec = asRec(raw);
    const jobId = rec ? tasteString(rec['job_id'], 100) : null;
    if (jobId === null) {
      throw new TrackseerrHttpError(502, 'TrackSeerr returned an invalid history import job id');
    }
    return { jobId };
  }

  async function sendHistoryImportBatch(
    user: AuthUser,
    jobId: string,
    request: HistoryImportBatchRequest,
  ): Promise<HistoryImportBatchResponse> {
    const validJobId = assertValidJobId(jobId);
    const raw = await ctx.requestJson<unknown>(
      user,
      `/api/account/spotify-history/jobs/${validJobId}/plays`,
      {
        method: 'POST',
        body: {
          plays: request.plays,
          batch_no: request.batchNo,
        },
      },
    );
    const rec = asRec(raw) ?? {};
    return {
      accepted: nonNegInt(rec['accepted']),
      duplicates: nonNegInt(rec['duplicates']),
      rejected: nonNegInt(rec['rejected']),
    };
  }

  async function finishHistoryImport(user: AuthUser, jobId: string): Promise<HistoryImportProgress> {
    const validJobId = assertValidJobId(jobId);
    const raw = await ctx.requestJson<unknown>(
      user,
      `/api/account/spotify-history/jobs/${validJobId}/finish`,
      { method: 'POST' },
    );
    return normalizeHistoryProgress(raw, validJobId);
  }

  async function abortHistoryImport(user: AuthUser, jobId: string): Promise<HistoryImportProgress> {
    const validJobId = assertValidJobId(jobId);
    const raw = await ctx.requestJson<unknown>(
      user,
      `/api/account/spotify-history/jobs/${validJobId}/abort`,
      { method: 'POST' },
    );
    return normalizeHistoryProgress(raw, validJobId);
  }

  async function getHistoryImportStatus(
    user: AuthUser,
    jobId: string,
  ): Promise<HistoryImportProgress> {
    const validJobId = assertValidJobId(jobId);
    const raw = await ctx.requestJson<unknown>(user, `/api/account/spotify-history/${validJobId}`);
    return normalizeHistoryProgress(raw, validJobId);
  }

  return {
    getTasteMap,
    getTasteMapTimeline,
    getTasteSettings,
    putTasteGenres,
    postTasteFeedback,
    deleteTasteFeedback,
    postGemEvent,
    postDiscoverEvent,
    isTasteAvailableFor,
    startHistoryImport,
    sendHistoryImportBatch,
    finishHistoryImport,
    abortHistoryImport,
    getHistoryImportStatus,
  };
}
