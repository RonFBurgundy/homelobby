import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type {
  AuthUser,
  HistoryImportBatchResponse,
  HistoryImportProgress,
  HistoryImportSourcesResponse,
  StartHistoryImportResponse,
  TasteMap,
  TasteSettings,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, resolveIdentityUser, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { MusicTasteSource } from '../services/musicTaste/index.js';

const emptySettings: TasteSettings = {
  likedGenres: [],
  hiddenGenres: [],
  moreArtists: [],
  hiddenArtists: [],
  suggestedGenres: [],
};

const emptyMap: TasteMap = {
  genres: [],
  artists: [],
  links: [],
  window: '365d',
  builtAt: '2026-12-01T00:00:00Z',
  status: 'ready',
  name: 'Test',
  deezerId: '',
  imageUrl: '',
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const samplePlay = {
  a: 'Boards of Canada',
  t: 'Roygbiv',
  l: 'Music Has the Right to Children',
  p: '2024-05-01T12:34:56Z',
  ms: 151000,
};

describe('listening-history import routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  interface Setup {
    readonly cookie: string;
    readonly csrf: string;
  }

  async function setup(opts: {
    readonly trackseerrFetch?: typeof fetch;
    readonly extra?: readonly MusicTasteSource[];
    readonly unlinked?: boolean;
    readonly denyMusic?: boolean;
  }): Promise<Setup> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
      ...(opts.trackseerrFetch
        ? { TRACKSEERR_URL: 'http://192.168.1.10:5251', TRACKSEERR_API_KEY: 'trackseerr-secret-key' }
        : {}),
    });
    db = openDatabase(':memory:');
    let userId: number;
    if (opts.unlinked) {
      const r = resolveIdentityUser(
        db,
        {
          provider: 'fake-pw',
          externalId: 'alice',
          username: 'alice',
          email: null,
          emailVerified: false,
          thumb: null,
          role: 'user',
        },
        { matchByVerifiedEmail: false, autoRegister: true },
      );
      if (r.status !== 'ok') throw new Error('user not created');
      userId = r.userId;
    } else {
      userId = upsertUser(db, {
        plexUserId: '55601',
        username: 'alice',
        email: 'alice@example.com',
        thumb: null,
        role: 'user',
      }).id;
    }
    if (opts.denyMusic) {
      db.prepare(
        "INSERT INTO user_feature_denials (subject, feature_id, created_at, updated_at) VALUES (?, 'music', 'now', 'now')",
      ).run(opts.unlinked ? 'fake-pw:alice' : 'plex:55601');
    }
    const session = createSession(db, { userId, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config }),
      ...(opts.trackseerrFetch
        ? { trackseerr: createTrackseerrClient({ config, fetchImpl: opts.trackseerrFetch }) }
        : {}),
      ...(opts.extra ? { extraMusicTasteSources: opts.extra } : {}),
      logger: false,
    });
    return { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, csrf: session.csrfToken };
  }

  const headers = (s: Setup): Record<string, string> => ({
    cookie: s.cookie,
    [CSRF_HEADER_NAME]: s.csrf,
  });

  describe('TrackSeerr adapter', () => {
    it('relays start, batch, status, finish and abort with X-Api-User and snake_case mapping', async () => {
      const calls: { method: string; path: string; body: unknown; apiUser: string | null }[] = [];
      const f = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        const apiUser = new Headers(init?.headers).get('X-Api-User');
        calls.push({ method, path: url.pathname, body, apiUser });

        if (url.pathname === '/api/account/spotify-history/jobs' && method === 'POST') {
          return json({ job_id: 'job_abc-123' }, 202);
        }
        if (url.pathname === '/api/account/spotify-history/jobs/job_abc-123/plays') {
          return json({ accepted: 1, duplicates: 0, rejected: 0 });
        }
        if (url.pathname === '/api/account/spotify-history/job_abc-123') {
          return json({
            parsed: 1,
            imported: 1,
            duplicates: 0,
            skipped_short: 0,
            sent_to_listenbrainz: 1,
            total_plays: 1,
            status: 'running',
            message: null,
          });
        }
        if (url.pathname === '/api/account/spotify-history/jobs/job_abc-123/finish') {
          return json({
            job_id: 'job_abc-123',
            parsed: 1,
            imported: 1,
            duplicates: 0,
            skipped_short: 0,
            sent_to_listenbrainz: 1,
            total_plays: 1,
            status: 'completed',
            message: 'Done',
          });
        }
        if (url.pathname === '/api/account/spotify-history/jobs/job_abc-123/abort') {
          return json({
            parsed: 1,
            imported: 0,
            duplicates: 0,
            skipped_short: 0,
            sent_to_listenbrainz: 0,
            total_plays: 1,
            status: 'failed',
            message: 'Aborted by user',
          });
        }
        return json({ detail: 'unexpected' }, 500);
      });

      const s = await setup({ trackseerrFetch: f });

      const sources = await app!.inject({
        method: 'GET',
        url: '/api/taste/history-import/sources',
        headers: { cookie: s.cookie },
      });
      expect(sources.statusCode).toBe(200);
      expect(sources.json<HistoryImportSourcesResponse>()).toEqual({
        sources: [{ id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] }],
      });

      const start = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs',
        headers: headers(s),
        payload: { sendToListenbrainz: true, totalPlays: 1 },
      });
      expect(start.statusCode).toBe(202);
      expect(start.json<StartHistoryImportResponse>()).toEqual({ jobId: 'job_abc-123' });

      const batch = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs/job_abc-123/plays',
        headers: headers(s),
        payload: { plays: [samplePlay], batchNo: 0 },
      });
      expect(batch.statusCode).toBe(200);
      expect(batch.json<HistoryImportBatchResponse>()).toEqual({
        accepted: 1,
        duplicates: 0,
        rejected: 0,
      });

      const status = await app!.inject({
        method: 'GET',
        url: '/api/taste/history-import/trackseerr/jobs/job_abc-123',
        headers: { cookie: s.cookie },
      });
      expect(status.statusCode).toBe(200);
      expect(status.json<HistoryImportProgress>()).toEqual({
        jobId: 'job_abc-123',
        parsed: 1,
        imported: 1,
        duplicates: 0,
        skippedShort: 0,
        sentToListenbrainz: 1,
        totalPlays: 1,
        status: 'running',
        message: null,
      });

      const finish = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs/job_abc-123/finish',
        headers: headers(s),
      });
      expect(finish.statusCode).toBe(200);
      expect(finish.json<HistoryImportProgress>()).toEqual({
        jobId: 'job_abc-123',
        parsed: 1,
        imported: 1,
        duplicates: 0,
        skippedShort: 0,
        sentToListenbrainz: 1,
        totalPlays: 1,
        status: 'completed',
        message: 'Done',
      });

      const abort = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs/job_abc-123/abort',
        headers: headers(s),
      });
      expect(abort.statusCode).toBe(200);
      expect(abort.json<HistoryImportProgress>()).toEqual({
        jobId: 'job_abc-123',
        parsed: 1,
        imported: 0,
        duplicates: 0,
        skippedShort: 0,
        sentToListenbrainz: 0,
        totalPlays: 1,
        status: 'failed',
        message: 'Aborted by user',
      });

      expect(calls).toHaveLength(5);
      for (const c of calls) {
        expect(c.apiUser).toBe('55601');
      }
      expect(calls[0]?.body).toEqual({
        service: 'spotify',
        send_to_listenbrainz: true,
        total_plays: 1,
      });
      expect(calls[1]?.body).toEqual({ plays: [samplePlay], batch_no: 0 });
    });

    it('relays ytmusic format as service and passes v and ms: 0 through unchanged', async () => {
      const calls: { path: string; body: unknown }[] = [];
      const f = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ path: url.pathname, body });

        if (url.pathname === '/api/account/spotify-history/jobs') {
          return json({ job_id: 'yt_job_1' }, 202);
        }
        if (url.pathname === '/api/account/spotify-history/jobs/yt_job_1/plays') {
          return json({ accepted: 1, duplicates: 0, rejected: 0 });
        }
        return json({ detail: 'unexpected' }, 500);
      });

      const s = await setup({ trackseerrFetch: f });

      const start = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs',
        headers: headers(s),
        payload: { format: 'ytmusic', sendToListenbrainz: false, totalPlays: 1 },
      });
      expect(start.statusCode).toBe(202);

      const ytPlay = {
        a: 'Aphex Twin',
        t: 'Avril 14th',
        l: null,
        p: '2024-05-01T12:34:56Z',
        ms: 0,
        v: 'MBFXDa2_0-k',
      };
      const batch = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs/yt_job_1/plays',
        headers: headers(s),
        payload: { plays: [ytPlay], batchNo: 0 },
      });
      expect(batch.statusCode).toBe(200);

      expect(calls).toEqual([
        {
          path: '/api/account/spotify-history/jobs',
          body: { service: 'ytmusic', send_to_listenbrainz: false, total_plays: 1 },
        },
        {
          path: '/api/account/spotify-history/jobs/yt_job_1/plays',
          body: { plays: [ytPlay], batch_no: 0 },
        },
      ]);
    });

    it('maps 409, 429, 403, 400 and 5xx to fixed user-facing messages and never echoes upstream bodies', async () => {
      const cases: readonly { upstream: number; expectedStatus: number; expectedError: string }[] = [
        {
          upstream: 409,
          expectedStatus: 409,
          expectedError: 'An import is already running. Wait for it to finish, then try again.',
        },
        {
          upstream: 429,
          expectedStatus: 429,
          expectedError: "You've reached today's import limit. Try again tomorrow.",
        },
        {
          upstream: 403,
          expectedStatus: 403,
          expectedError: "This music server doesn't accept changes right now.",
        },
        {
          upstream: 400,
          expectedStatus: 400,
          expectedError: 'The music server refused this batch.',
        },
        {
          upstream: 500,
          expectedStatus: 502,
          expectedError: 'The music server could not be reached right now.',
        },
      ];

      let nextUpstream = 500;
      const f = vi.fn<typeof fetch>().mockImplementation(async () =>
        json({ detail: `secret-upstream-error-${nextUpstream}` }, nextUpstream),
      );
      const s = await setup({ trackseerrFetch: f });

      for (const c of cases) {
        nextUpstream = c.upstream;
        const res = await app!.inject({
          method: 'POST',
          url: '/api/taste/history-import/trackseerr/jobs',
          headers: headers(s),
          payload: { totalPlays: 10 },
        });
        expect(res.statusCode).toBe(c.expectedStatus);
        expect(res.json()).toEqual({ error: c.expectedError });
        expect(res.body).not.toContain('secret-upstream-error');
      }
    });
  });

  describe('validation, auth, CSRF and feature switch', () => {
    it('rejects >5000 plays, bad ms/timestamp, bad jobId, and unknown sourceId', async () => {
      const f = vi.fn<typeof fetch>();
      const s = await setup({ trackseerrFetch: f });

      const tooMany = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs/job1/plays',
        headers: headers(s),
        payload: {
          plays: Array.from({ length: 5001 }, () => samplePlay),
          batchNo: 0,
        },
      });
      expect(tooMany.statusCode).toBe(400);

      const badMs = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs/job1/plays',
        headers: headers(s),
        payload: {
          plays: [{ ...samplePlay, ms: 90_000_000 }],
          batchNo: 0,
        },
      });
      expect(badMs.statusCode).toBe(400);

      const badTimestamp = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs/job1/plays',
        headers: headers(s),
        payload: {
          plays: [{ ...samplePlay, p: '2024-05-01 12:34:56' }],
          batchNo: 0,
        },
      });
      expect(badTimestamp.statusCode).toBe(400);

      const badJobId = await app!.inject({
        method: 'GET',
        url: '/api/taste/history-import/trackseerr/jobs/..%2Fx',
        headers: { cookie: s.cookie },
      });
      expect(badJobId.statusCode).toBe(400);

      const unknownSource = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/unknown/jobs',
        headers: headers(s),
        payload: { totalPlays: 10 },
      });
      expect(unknownSource.statusCode).toBe(404);

      const badFormat = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs',
        headers: headers(s),
        payload: { format: 'deezer', totalPlays: 10 },
      });
      expect(badFormat.statusCode).toBe(400);

      const badVideoId = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs/job1/plays',
        headers: headers(s),
        payload: {
          plays: [{ ...samplePlay, v: 'bad id!' }],
          batchNo: 0,
        },
      });
      expect(badVideoId.statusCode).toBe(400);

      expect(f).not.toHaveBeenCalled();
    });

    it('accepts a 12-char video id in plays', async () => {
      const f = vi.fn<typeof fetch>().mockResolvedValueOnce(
        json({ accepted: 1, duplicates: 0, rejected: 0 }),
      );
      const s = await setup({ trackseerrFetch: f });

      const okVideoId = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs/job1/plays',
        headers: headers(s),
        payload: {
          plays: [{ ...samplePlay, v: 'abcdefghijkl' }],
          batchNo: 0,
        },
      });
      expect(okVideoId.statusCode).toBe(200);
      expect(f).toHaveBeenCalledTimes(1);
    });

    it('requires authentication on every route and CSRF on every POST', async () => {
      const f = vi.fn<typeof fetch>();
      const s = await setup({ trackseerrFetch: f });

      for (const [method, url] of [
        ['GET', '/api/taste/history-import/sources'],
        ['GET', '/api/taste/history-import/trackseerr/jobs/job1'],
        ['POST', '/api/taste/history-import/trackseerr/jobs'],
        ['POST', '/api/taste/history-import/trackseerr/jobs/job1/plays'],
        ['POST', '/api/taste/history-import/trackseerr/jobs/job1/finish'],
        ['POST', '/api/taste/history-import/trackseerr/jobs/job1/abort'],
      ] as const) {
        const unauthed = await app!.inject({ method, url });
        expect(unauthed.statusCode, `unauthed ${method} ${url}`).toBe(401);
      }

      for (const [url, payload] of [
        ['/api/taste/history-import/trackseerr/jobs', { totalPlays: 1 }],
        ['/api/taste/history-import/trackseerr/jobs/job1/plays', { plays: [samplePlay], batchNo: 0 }],
        ['/api/taste/history-import/trackseerr/jobs/job1/finish', undefined],
        ['/api/taste/history-import/trackseerr/jobs/job1/abort', undefined],
      ] as const) {
        const noCsrf = await app!.inject({
          method: 'POST',
          url,
          headers: { cookie: s.cookie },
          ...(payload ? { payload } : {}),
        });
        expect(noCsrf.statusCode, `noCsrf POST ${url}`).toBe(403);
      }

      expect(f).not.toHaveBeenCalled();
    });

    it('refuses a user denied the music feature on history-import routes', async () => {
      const f = vi.fn<typeof fetch>();
      const s = await setup({ trackseerrFetch: f, denyMusic: true });

      const sources = await app!.inject({
        method: 'GET',
        url: '/api/taste/history-import/sources',
        headers: { cookie: s.cookie },
      });
      expect(sources.statusCode).toBe(403);
      expect(sources.json<{ code: string }>().code).toBe('feature_disabled');

      const start = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/trackseerr/jobs',
        headers: headers(s),
        payload: { totalPlays: 1 },
      });
      expect(start.statusCode).toBe(403);
      expect(start.json<{ code: string }>().code).toBe('feature_disabled');

      expect(f).not.toHaveBeenCalled();
    });
  });

  describe('integration-agnostic registry', () => {
    function fakeTasteOnlySource(): MusicTasteSource {
      return {
        id: 'tasteonly',
        label: 'Taste Only',
        isConfigured: () => true,
        isAvailableFor: () => true,
        tasteMap: async () => emptyMap,
        tasteSettings: async () => emptySettings,
        setLikedGenres: async () => emptySettings,
        feedback: async () => ({
          ...emptySettings,
          effect: { lifted: 0, hidden: 0, favouriteAdded: false, favouritesFull: false, ratingSentTo: [] },
        }),
        undoFeedback: async () => emptySettings,
        recordEvent: async () => undefined,
      };
    }

    function fakeImporterSource(events: string[]): MusicTasteSource {
      return {
        ...fakeTasteOnlySource(),
        id: 'fakefm',
        label: 'Fake FM',
        isAvailableFor: (user: AuthUser) => user.username === 'alice',
        historyImport: {
          formats: ['spotify'],
          start: async (_user, req) => {
            events.push(`start:${req.totalPlays}:${req.sendToListenbrainz}`);
            return { jobId: 'fake-job-1' };
          },
          sendBatch: async (_user, jobId, req) => {
            events.push(`batch:${jobId}:${req.batchNo}:${req.plays.length}`);
            return { accepted: req.plays.length, duplicates: 0, rejected: 0 };
          },
          finish: async (_user, jobId) => {
            events.push(`finish:${jobId}`);
            return {
              jobId,
              parsed: 1,
              imported: 1,
              duplicates: 0,
              skippedShort: 0,
              sentToListenbrainz: 0,
              totalPlays: 1,
              status: 'completed',
              message: null,
            };
          },
          status: async (_user, jobId) => ({
            jobId,
            parsed: 1,
            imported: 1,
            duplicates: 0,
            skippedShort: 0,
            sentToListenbrainz: 0,
            totalPlays: 1,
            status: 'completed',
            message: null,
          }),
          abort: async (_user, jobId) => ({
            jobId,
            parsed: 0,
            imported: 0,
            duplicates: 0,
            skippedShort: 0,
            sentToListenbrainz: 0,
            totalPlays: 1,
            status: 'failed',
            message: 'Aborted',
          }),
        },
      };
    }

    it('lists both TrackSeerr and a second importer source, and runs start -> batch -> finish against the fake', async () => {
      const events: string[] = [];
      const tsFetch = vi.fn<typeof fetch>();
      const s = await setup({
        trackseerrFetch: tsFetch,
        extra: [fakeTasteOnlySource(), fakeImporterSource(events)],
      });

      const sources = await app!.inject({
        method: 'GET',
        url: '/api/taste/history-import/sources',
        headers: { cookie: s.cookie },
      });
      expect(sources.statusCode).toBe(200);
      expect(sources.json<HistoryImportSourcesResponse>()).toEqual({
        sources: [
          { id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] },
          { id: 'fakefm', label: 'Fake FM', formats: ['spotify'] },
        ],
      });

      const rejectedFormat = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/fakefm/jobs',
        headers: headers(s),
        payload: { format: 'ytmusic', totalPlays: 1 },
      });
      expect(rejectedFormat.statusCode).toBe(400);
      expect(rejectedFormat.json()).toEqual({
        error: 'This source does not accept that kind of file',
      });
      expect(events).toEqual([]);

      const unsupported = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/tasteonly/jobs',
        headers: headers(s),
        payload: { totalPlays: 1 },
      });
      expect(unsupported.statusCode).toBe(404);

      const start = await app!.inject({
        method: 'POST',
        url: '/api/taste/history-import/fakefm/jobs',
        headers: headers(s),
        payload: { totalPlays: 1 },
      });
      expect(start.statusCode).toBe(202);
      const { jobId } = start.json<StartHistoryImportResponse>();

      const batch = await app!.inject({
        method: 'POST',
        url: `/api/taste/history-import/fakefm/jobs/${jobId}/plays`,
        headers: headers(s),
        payload: { plays: [samplePlay], batchNo: 0 },
      });
      expect(batch.statusCode).toBe(200);

      const finish = await app!.inject({
        method: 'POST',
        url: `/api/taste/history-import/fakefm/jobs/${jobId}/finish`,
        headers: headers(s),
      });
      expect(finish.statusCode).toBe(200);
      expect(finish.json<HistoryImportProgress>().status).toBe('completed');

      expect(events).toEqual([
        'start:1:false',
        'batch:fake-job-1:0:1',
        'finish:fake-job-1',
      ]);
      expect(tsFetch).not.toHaveBeenCalled();
    });
  });
});
