import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HistoryImportProgress, HistoryImportSourceInfo } from '@homelobby/shared';
import {
  abortHistoryImport,
  fetchHistoryImportSources,
  fetchHistoryImportStatus,
  finishHistoryImport,
  sendHistoryImportPlays,
  startHistoryImport,
} from '../../services/musicTasteApi';
import {
  SpotifyHistoryImportBody,
  type SpotifyHistoryImportBodyProps,
} from '../music/SpotifyHistoryImport';

const hookHarness = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  lastDeps: [] as Array<readonly unknown[] | undefined>,
  effectCursor: 0,
  pending: [] as Array<{ index: number; fn: () => void | (() => void) }>,
  cleanups: [] as Array<(() => void) | undefined>,
  callbackSlots: [] as Array<{ fn: unknown; deps: readonly unknown[] }>,
  callbackCursor: 0,
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T): [T, (v: T | ((prev: T) => T)) => void] => {
      const i = hookHarness.cursor++;
      if (!(i in hookHarness.slots)) hookHarness.slots[i] = initial;
      const setter = (v: T | ((prev: T) => T)): void => {
        const next = typeof v === 'function' ? (v as (prev: T) => T)(hookHarness.slots[i] as T) : v;
        hookHarness.slots[i] = next;
      };
      return [hookHarness.slots[i] as T, setter];
    },
    useRef: <T,>(initial: T): { current: T } => {
      const i = hookHarness.cursor++;
      if (!(i in hookHarness.slots)) hookHarness.slots[i] = { current: initial };
      return hookHarness.slots[i] as { current: T };
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T => {
      const i = hookHarness.callbackCursor++;
      const prev = hookHarness.callbackSlots[i];
      if (!prev || prev.deps.some((d, n) => !Object.is(d, deps[n]))) {
        hookHarness.callbackSlots[i] = { fn, deps };
      }
      return hookHarness.callbackSlots[i]!.fn as T;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const i = hookHarness.effectCursor++;
      const prev = hookHarness.lastDeps[i];
      const changed = !prev || !deps || deps.some((d, n) => !Object.is(d, prev[n]));
      if (changed) {
        hookHarness.lastDeps[i] = deps;
        hookHarness.pending.push({ index: i, fn });
      }
    },
  };
});

import {
  useSpotifyHistoryImport,
  type HistoryImportApi,
  type UseSpotifyHistoryImportOptions,
  type UseSpotifyHistoryImportResult,
} from '../../hooks/useSpotifyHistoryImport';

function resetHookHarness(): void {
  hookHarness.slots.length = 0;
  hookHarness.cursor = 0;
  hookHarness.lastDeps.length = 0;
  hookHarness.effectCursor = 0;
  hookHarness.pending.length = 0;
  hookHarness.cleanups.length = 0;
  hookHarness.callbackSlots.length = 0;
  hookHarness.callbackCursor = 0;
}

function renderHook(opts: UseSpotifyHistoryImportOptions): UseSpotifyHistoryImportResult {
  hookHarness.cursor = 0;
  hookHarness.effectCursor = 0;
  hookHarness.callbackCursor = 0;
  return useSpotifyHistoryImport(opts);
}

async function flushMicrotasks(ticks = 12): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

async function flushEffects(): Promise<void> {
  const queue = hookHarness.pending.splice(0);
  for (const item of queue) {
    hookHarness.cleanups[item.index]?.();
    const cleanup = item.fn();
    hookHarness.cleanups[item.index] = typeof cleanup === 'function' ? cleanup : undefined;
  }
  await flushMicrotasks();
}

function unmountHook(): void {
  for (const cleanup of hookHarness.cleanups) {
    cleanup?.();
  }
  hookHarness.cleanups.length = 0;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createFetchApi(fetchImpl: typeof fetch): HistoryImportApi {
  return {
    fetchSources: () => fetchHistoryImportSources(fetchImpl),
    startJob: (sourceId, req, csrfToken) => startHistoryImport(sourceId, req, csrfToken, fetchImpl),
    sendPlays: (sourceId, jobId, req, csrfToken) => sendHistoryImportPlays(sourceId, jobId, req, csrfToken, fetchImpl),
    finishJob: (sourceId, jobId, csrfToken) => finishHistoryImport(sourceId, jobId, csrfToken, fetchImpl),
    abortJob: (sourceId, jobId, csrfToken) => abortHistoryImport(sourceId, jobId, csrfToken, fetchImpl),
    getStatus: (sourceId, jobId) => fetchHistoryImportStatus(sourceId, jobId, fetchImpl),
  };
}

function makeSpotifyJsonFile(count: number): File {
  const rows = Array.from({ length: count }, (_, i) => ({
    ts: `2024-03-01T12:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`,
    ms_played: 120_000,
    master_metadata_track_name: `Track ${i}`,
    master_metadata_album_artist_name: `Artist ${i}`,
    master_metadata_album_album_name: 'Album',
  }));
  return new File([JSON.stringify(rows)], 'Streaming_History_Audio_0.json', { type: 'application/json' });
}

function renderBody(overrides: Partial<SpotifyHistoryImportBodyProps> = {}): string {
  const sources: readonly HistoryImportSourceInfo[] = overrides.sources ?? [
    { id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] },
  ];
  return renderToStaticMarkup(
    <SpotifyHistoryImportBody
      sources={sources}
      selectedSourceId={sources[0]?.id ?? ''}
      onSourceChange={() => undefined}
      canSendToListenbrainz={false}
      sendToListenbrainz={false}
      onSendToListenbrainzChange={() => undefined}
      phase={{ kind: 'idle' }}
      disabled={false}
      onSelectFile={() => undefined}
      onCancel={() => undefined}
      onOpenGuide={() => undefined}
      {...overrides}
    />,
  );
}

describe('SpotifyHistoryImportBody rendering', () => {
  it('renders nothing when there are no sources', () => {
    expect(renderBody({ sources: [] })).toBe('');
  });

  it('renders the idle instructions, labelled file input, guide links, and hides ListenBrainz/select when not applicable', () => {
    const html = renderBody();
    expect(html).toContain('Import your listening history');
    expect(html).toContain('Pick the ZIP Spotify or Google Takeout emailed you.');
    expect(html).toContain('accept=".zip,.json"');
    expect(html).toContain('How to get your Spotify data');
    expect(html).toContain('#/guides?guide=spotify-history');
    expect(html).toContain('How to get your YouTube Music data');
    expect(html).toContain('#/guides?guide=ytmusic-history');
    expect(html).not.toContain('Also send to my ListenBrainz');
    expect(html).not.toContain('<select');
  });

  it('hides the YouTube Music guide link when no source lists ytmusic', () => {
    const html = renderBody({
      sources: [{ id: 'fake', label: 'Fake', formats: ['spotify'] }],
    });
    expect(html).toContain('How to get your Spotify data');
    expect(html).not.toContain('How to get your YouTube Music data');
    expect(html).not.toContain('#/guides?guide=ytmusic-history');
  });

  it('shows ListenBrainz checkbox (off by default) when connected and source select when multiple sources exist', () => {
    const html = renderBody({
      canSendToListenbrainz: true,
      sendToListenbrainz: false,
      sources: [
        { id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] },
        { id: 'local', label: 'Local Taste', formats: ['spotify'] },
      ],
      selectedSourceId: 'local',
    });
    expect(html).toContain('Also send to my ListenBrainz');
    expect(html).not.toContain('checked=""');
    expect(html).toContain('<select');
    expect(html).toContain('TrackSeerr');
    expect(html).toContain('Local Taste');
  });

  it('renders reading and sending progress bars with Cancel button, done counts, and error alert', () => {
    const reading = renderBody({ phase: { kind: 'reading', filesRead: 2, playsFound: 150 } });
    expect(reading).toContain('role="progressbar"');
    expect(reading).toContain('aria-valuenow="0"');
    expect(reading).toContain('Reading files… 2 files, 150 plays found');
    expect(reading).toContain('Cancel');

    const sending = renderBody({ phase: { kind: 'sending', batchIndex: 2, totalBatches: 4 } });
    expect(sending).toContain('aria-valuenow="50"');
    expect(sending).toContain('Sending… batch 2 of 4');

    const doneNoLb = renderBody({
      phase: {
        kind: 'done',
        format: 'spotify',
        imported: 10,
        sentToListenbrainz: 0,
        duplicates: 2,
        skippedShort: 3,
        listenbrainzRequested: false,
      },
    });
    expect(doneNoLb).toContain('Done. 10 added, 2 already here.');
    expect(doneNoLb).not.toContain('sent to ListenBrainz');
    expect(doneNoLb).toContain('3 plays under 30 seconds were skipped.');

    const doneWithLb = renderBody({
      phase: {
        kind: 'done',
        format: 'spotify',
        imported: 10,
        sentToListenbrainz: 8,
        duplicates: 2,
        skippedShort: 0,
        listenbrainzRequested: true,
      },
    });
    expect(doneWithLb).toContain('Done. 10 added, 8 sent to ListenBrainz, 2 already here.');
    expect(doneWithLb).not.toContain('plays under 30 seconds were skipped');

    const doneYtMusic = renderBody({
      phase: {
        kind: 'done',
        format: 'ytmusic',
        imported: 5,
        sentToListenbrainz: 0,
        duplicates: 1,
        skippedShort: 0,
        listenbrainzRequested: false,
      },
    });
    expect(doneYtMusic).toContain('Done. 5 added, 1 already here.');
    expect(doneYtMusic).not.toContain('under 30 seconds');
    expect(doneYtMusic).toContain('YouTube Music doesn&#x27;t record how long a song played');

    const err = renderBody({ phase: { kind: 'error', message: 'An import is already running.' } });
    expect(err).toContain('role="alert"');
    expect(err).toContain('An import is already running.');
  });
});

describe('useSpotifyHistoryImport interactive lifecycle', () => {
  beforeEach(() => {
    resetHookHarness();
    vi.useFakeTimers();
  });

  afterEach(() => {
    unmountHook();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('imports a JSON file in sequential batches, ticks ListenBrainz, finishes, and polls until completed', async () => {
    const runningProgress: HistoryImportProgress = {
      jobId: 'job-1',
      parsed: 5002,
      imported: 2500,
      duplicates: 0,
      skippedShort: 0,
      sentToListenbrainz: 2500,
      totalPlays: 5002,
      status: 'running',
      message: null,
    };
    const doneProgress: HistoryImportProgress = {
      jobId: 'job-1',
      parsed: 5002,
      imported: 5000,
      duplicates: 2,
      skippedShort: 0,
      sentToListenbrainz: 5000,
      totalPlays: 5002,
      status: 'completed',
      message: 'Done',
    };

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === '/api/taste/history-import/sources') {
        return jsonResponse({
          sources: [{ id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] }],
        });
      }
      if (url === '/api/taste/history-import/trackseerr/jobs' && init?.method === 'POST') {
        return jsonResponse({ jobId: 'job-1' }, 202);
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-1/plays') {
        return jsonResponse({ accepted: 1, duplicates: 0, rejected: 0 });
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-1/finish') {
        return jsonResponse(runningProgress);
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-1') {
        return jsonResponse(doneProgress);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const opts: UseSpotifyHistoryImportOptions = {
      csrfToken: 'csrf-tok',
      canSendToListenbrainz: true,
      api: createFetchApi(fetchMock),
    };

    let hook = renderHook(opts);
    await flushEffects();
    hook = renderHook(opts);
    expect(hook.sources).toHaveLength(1);
    expect(hook.sendToListenbrainz).toBe(false);

    hook.setSendToListenbrainz(true);
    hook = renderHook(opts);
    expect(hook.sendToListenbrainz).toBe(true);

    // 5002 plays -> 2 batches (5000 + 2)
    const runPromise = hook.startImport(makeSpotifyJsonFile(5002));
    // Flush parsing + start + batches + finish into poll wait
    await vi.waitFor(() => {
      const current = renderHook(opts);
      expect(current.phase.kind).toBe('finishing');
    });

    // Advance 2s poll interval
    await vi.advanceTimersByTimeAsync(2000);
    await runPromise;

    hook = renderHook(opts);
    expect(hook.phase).toEqual({
      kind: 'done',
      format: 'spotify',
      imported: 5000,
      sentToListenbrainz: 5000,
      duplicates: 2,
      skippedShort: 0,
      listenbrainzRequested: true,
    });

    const startCall = fetchMock.mock.calls[1];
    expect(JSON.parse(String(startCall?.[1]?.body))).toEqual({
      format: 'spotify',
      sendToListenbrainz: true,
      totalPlays: 5002,
    });
    const batchCalls = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/plays'));
    expect(batchCalls).toHaveLength(2);
    expect(JSON.parse(String(batchCalls[0]?.[1]?.body)).batchNo).toBe(0);
    expect(JSON.parse(String(batchCalls[1]?.[1]?.body)).batchNo).toBe(1);
  });

  it('retries a failed batch once with the same batchNo and uses the chosen source id across two sources', async () => {
    let playAttempts = 0;
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === '/api/taste/history-import/sources') {
        return jsonResponse({
          sources: [
            { id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] },
            { id: 'alt-source', label: 'Alt Source', formats: ['spotify'] },
          ],
        });
      }
      if (url === '/api/taste/history-import/alt-source/jobs' && init?.method === 'POST') {
        return jsonResponse({ jobId: 'job-alt' }, 202);
      }
      if (url === '/api/taste/history-import/alt-source/jobs/job-alt/plays') {
        playAttempts += 1;
        if (playAttempts === 1) {
          return jsonResponse({ error: 'Temporary error' }, 500);
        }
        return jsonResponse({ accepted: 2, duplicates: 0, rejected: 0 });
      }
      if (url === '/api/taste/history-import/alt-source/jobs/job-alt/finish') {
        return jsonResponse({
          jobId: 'job-alt',
          parsed: 2,
          imported: 2,
          duplicates: 0,
          skippedShort: 0,
          sentToListenbrainz: 0,
          totalPlays: 2,
          status: 'completed',
          message: null,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const opts: UseSpotifyHistoryImportOptions = {
      csrfToken: 'csrf-tok',
      canSendToListenbrainz: false,
      api: createFetchApi(fetchMock),
    };

    let hook = renderHook(opts);
    await flushEffects();
    hook = renderHook(opts);
    expect(hook.sources).toHaveLength(2);
    hook.setSelectedSourceId('alt-source');
    hook = renderHook(opts);

    await hook.startImport(makeSpotifyJsonFile(2));
    hook = renderHook(opts);

    expect(playAttempts).toBe(2);
    expect(hook.phase).toEqual({
      kind: 'done',
      format: 'spotify',
      imported: 2,
      sentToListenbrainz: 0,
      duplicates: 0,
      skippedShort: 0,
      listenbrainzRequested: false,
    });
    const batchCalls = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/plays'));
    expect(batchCalls.map((c) => String(c[0]))).toEqual([
      '/api/taste/history-import/alt-source/jobs/job-alt/plays',
      '/api/taste/history-import/alt-source/jobs/job-alt/plays',
    ]);
    expect(JSON.parse(String(batchCalls[0]?.[1]?.body)).batchNo).toBe(0);
    expect(JSON.parse(String(batchCalls[1]?.[1]?.body)).batchNo).toBe(0);
  });

  it('shows server 409 error text as-is', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === '/api/taste/history-import/sources') {
        return jsonResponse({
          sources: [{ id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] }],
        });
      }
      if (url === '/api/taste/history-import/trackseerr/jobs') {
        return jsonResponse({ error: 'An import is already running for this account.' }, 409);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const opts: UseSpotifyHistoryImportOptions = {
      csrfToken: 'csrf-tok',
      canSendToListenbrainz: false,
      api: createFetchApi(fetchMock),
    };

    let hook = renderHook(opts);
    await flushEffects();
    hook = renderHook(opts);

    await hook.startImport(makeSpotifyJsonFile(2));
    hook = renderHook(opts);
    expect(hook.phase).toEqual({
      kind: 'error',
      message: 'An import is already running for this account.',
    });
  });

  it('calls abort and stops when Cancel is clicked mid-import', async () => {
    let resolvePlays!: (r: Response) => void;
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url === '/api/taste/history-import/sources') {
        return Promise.resolve(
          jsonResponse({
            sources: [{ id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] }],
          }),
        );
      }
      if (url === '/api/taste/history-import/trackseerr/jobs') {
        return Promise.resolve(jsonResponse({ jobId: 'job-cancel' }, 202));
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-cancel/plays') {
        return new Promise<Response>((resolve) => {
          resolvePlays = resolve;
        });
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-cancel/abort') {
        return Promise.resolve(
          jsonResponse({
            jobId: 'job-cancel',
            parsed: 0,
            imported: 0,
            duplicates: 0,
            skippedShort: 0,
            sentToListenbrainz: 0,
            totalPlays: 2,
            status: 'failed',
            message: 'Aborted',
          }),
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const opts: UseSpotifyHistoryImportOptions = {
      csrfToken: 'csrf-tok',
      canSendToListenbrainz: false,
      api: createFetchApi(fetchMock),
    };

    let hook = renderHook(opts);
    await flushEffects();
    hook = renderHook(opts);

    const runPromise = hook.startImport(makeSpotifyJsonFile(2));
    await vi.waitFor(() => {
      expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith('/plays'))).toBe(true);
    });

    hook = renderHook(opts);
    hook.cancelImport();
    resolvePlays(jsonResponse({ accepted: 2, duplicates: 0, rejected: 0 }));
    await runPromise;

    hook = renderHook(opts);
    expect(hook.phase).toEqual({ kind: 'cancelled' });
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith('/abort'))).toBe(true);
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith('/finish'))).toBe(false);
  });

  it('aborts an active job on unmount', async () => {
    let resolvePlays!: (r: Response) => void;
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url === '/api/taste/history-import/sources') {
        return Promise.resolve(
          jsonResponse({
            sources: [{ id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] }],
          }),
        );
      }
      if (url === '/api/taste/history-import/trackseerr/jobs') {
        return Promise.resolve(jsonResponse({ jobId: 'job-unmount' }, 202));
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-unmount/plays') {
        return new Promise<Response>((resolve) => {
          resolvePlays = resolve;
        });
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-unmount/abort') {
        return Promise.resolve(
          jsonResponse({
            jobId: 'job-unmount',
            parsed: 0,
            imported: 0,
            duplicates: 0,
            skippedShort: 0,
            sentToListenbrainz: 0,
            totalPlays: 2,
            status: 'failed',
            message: 'Aborted',
          }),
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const opts: UseSpotifyHistoryImportOptions = {
      csrfToken: 'csrf-tok',
      canSendToListenbrainz: false,
      api: createFetchApi(fetchMock),
    };

    let hook = renderHook(opts);
    await flushEffects();
    hook = renderHook(opts);

    const runPromise = hook.startImport(makeSpotifyJsonFile(2));
    await vi.waitFor(() => {
      expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith('/plays'))).toBe(true);
    });

    unmountHook();
    resolvePlays(jsonResponse({ accepted: 2, duplicates: 0, rejected: 0 }));
    await runPromise;

    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith('/abort'))).toBe(true);
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith('/finish'))).toBe(false);
  });

  it('aborts and shows the error when a batch fails twice, and shows server message when poll returns failed', async () => {
    let attempts = 0;
    const failBatchFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === '/api/taste/history-import/sources') {
        return jsonResponse({
          sources: [{ id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] }],
        });
      }
      if (url === '/api/taste/history-import/trackseerr/jobs') {
        return jsonResponse({ jobId: 'job-fail' }, 202);
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-fail/plays') {
        attempts += 1;
        return jsonResponse({ error: 'Upstream rejected batch' }, 502);
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-fail/abort') {
        return jsonResponse({
          jobId: 'job-fail',
          parsed: 0,
          imported: 0,
          duplicates: 0,
          skippedShort: 0,
          sentToListenbrainz: 0,
          totalPlays: 2,
          status: 'failed',
          message: 'Aborted',
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const opts1: UseSpotifyHistoryImportOptions = {
      csrfToken: 'csrf-tok',
      canSendToListenbrainz: false,
      api: createFetchApi(failBatchFetch),
    };
    let hook = renderHook(opts1);
    await flushEffects();
    hook = renderHook(opts1);
    await hook.startImport(makeSpotifyJsonFile(2));
    hook = renderHook(opts1);
    expect(attempts).toBe(2);
    expect(hook.phase).toEqual({ kind: 'error', message: 'Upstream rejected batch' });
    expect(failBatchFetch.mock.calls.some((c) => String(c[0]).endsWith('/abort'))).toBe(true);

    resetHookHarness();
    const pollFailFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === '/api/taste/history-import/sources') {
        return jsonResponse({
          sources: [{ id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] }],
        });
      }
      if (url === '/api/taste/history-import/trackseerr/jobs') {
        return jsonResponse({ jobId: 'job-poll-fail' }, 202);
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-poll-fail/plays') {
        return jsonResponse({ accepted: 2, duplicates: 0, rejected: 0 });
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-poll-fail/finish') {
        return jsonResponse({
          jobId: 'job-poll-fail',
          parsed: 2,
          imported: 1,
          duplicates: 0,
          skippedShort: 0,
          sentToListenbrainz: 0,
          totalPlays: 2,
          status: 'running',
          message: null,
        });
      }
      if (url === '/api/taste/history-import/trackseerr/jobs/job-poll-fail') {
        return jsonResponse({
          jobId: 'job-poll-fail',
          parsed: 2,
          imported: 1,
          duplicates: 0,
          skippedShort: 0,
          sentToListenbrainz: 0,
          totalPlays: 2,
          status: 'failed',
          message: 'TrackSeerr import timed out.',
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const opts2: UseSpotifyHistoryImportOptions = {
      csrfToken: 'csrf-tok',
      canSendToListenbrainz: false,
      api: createFetchApi(pollFailFetch),
    };
    hook = renderHook(opts2);
    await flushEffects();
    hook = renderHook(opts2);
    const p = hook.startImport(makeSpotifyJsonFile(2));
    await vi.waitFor(() => {
      expect(renderHook(opts2).phase.kind).toBe('finishing');
    });
    await vi.advanceTimersByTimeAsync(2000);
    await p;
    hook = renderHook(opts2);
    expect(hook.phase).toEqual({ kind: 'error', message: 'TrackSeerr import timed out.' });
  });

  it('sends format ytmusic and renders the YouTube Music note without skipped-short copy', async () => {
    const startJob = vi.fn<HistoryImportApi['startJob']>().mockResolvedValue({ jobId: 'yt-job' });
    const sendPlays = vi
      .fn<HistoryImportApi['sendPlays']>()
      .mockResolvedValue({ accepted: 1, duplicates: 0, rejected: 0 });
    const finishJob = vi.fn<HistoryImportApi['finishJob']>().mockResolvedValue({
      jobId: 'yt-job',
      parsed: 1,
      imported: 1,
      duplicates: 0,
      skippedShort: 0,
      sentToListenbrainz: 0,
      totalPlays: 1,
      status: 'completed',
      message: null,
    });
    const api: HistoryImportApi = {
      fetchSources: () =>
        Promise.resolve({
          sources: [{ id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] }],
        }),
      startJob,
      sendPlays,
      finishJob,
      abortJob: vi.fn<HistoryImportApi['abortJob']>(),
      getStatus: vi.fn<HistoryImportApi['getStatus']>(),
    };
    const parseFile = vi.fn().mockResolvedValue({
      service: 'ytmusic',
      plays: [{ a: 'Artist', t: 'Song', l: null, p: '2024-03-01T12:00:00Z', v: 'dQw4w9WgXcQ' }],
      rowsSeen: 1,
      skippedShort: 0,
      skippedOther: 0,
      filesRead: 1,
    });

    const opts: UseSpotifyHistoryImportOptions = {
      csrfToken: 'csrf-tok',
      canSendToListenbrainz: false,
      api,
      parseFile,
    };

    let hook = renderHook(opts);
    await flushEffects();
    hook = renderHook(opts);
    await hook.startImport(new File(['[]'], 'watch-history.json', { type: 'application/json' }));
    hook = renderHook(opts);

    expect(startJob).toHaveBeenCalledWith(
      'trackseerr',
      { format: 'ytmusic', sendToListenbrainz: false, totalPlays: 1 },
      'csrf-tok',
    );
    expect(hook.phase).toEqual({
      kind: 'done',
      format: 'ytmusic',
      imported: 1,
      sentToListenbrainz: 0,
      duplicates: 0,
      skippedShort: 0,
      listenbrainzRequested: false,
    });

    const html = renderBody({ sources: hook.sources, phase: hook.phase });
    expect(html).not.toContain('under 30 seconds');
    expect(html).toContain('YouTube Music doesn&#x27;t record how long a song played');
  });

  it('rejects an unsupported format for the selected source without calling startJob, and allows supported formats on it', async () => {
    const startJob = vi.fn<HistoryImportApi['startJob']>().mockResolvedValue({ jobId: 'fake-job' });
    const sendPlays = vi
      .fn<HistoryImportApi['sendPlays']>()
      .mockResolvedValue({ accepted: 1, duplicates: 0, rejected: 0 });
    const finishJob = vi.fn<HistoryImportApi['finishJob']>().mockResolvedValue({
      jobId: 'fake-job',
      parsed: 1,
      imported: 1,
      duplicates: 0,
      skippedShort: 0,
      sentToListenbrainz: 0,
      totalPlays: 1,
      status: 'completed',
      message: null,
    });
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === '/api/taste/history-import/sources') {
        return jsonResponse({
          sources: [
            { id: 'trackseerr', label: 'TrackSeerr', formats: ['spotify', 'ytmusic'] },
            { id: 'fake', label: 'Fake', formats: ['spotify'] },
          ],
        });
      }
      if (url === '/api/taste/history-import/fake/jobs' && init?.method === 'POST') {
        const res = await startJob('fake', JSON.parse(String(init.body)), 'csrf-tok');
        return jsonResponse(res, 202);
      }
      if (url === '/api/taste/history-import/fake/jobs/fake-job/plays') {
        return jsonResponse(
          await sendPlays('fake', 'fake-job', JSON.parse(String(init?.body)), 'csrf-tok'),
        );
      }
      if (url === '/api/taste/history-import/fake/jobs/fake-job/finish') {
        return jsonResponse(await finishJob('fake', 'fake-job', 'csrf-tok'));
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const parseFile = vi
      .fn()
      .mockResolvedValueOnce({
        service: 'ytmusic',
        plays: [{ a: 'Artist', t: 'Song', l: null, p: '2024-03-01T12:00:00Z' }],
        rowsSeen: 1,
        skippedShort: 0,
        skippedOther: 0,
        filesRead: 1,
      })
      .mockResolvedValueOnce({
        service: 'spotify',
        plays: [{ a: 'Artist', t: 'Song', l: 'Album', p: '2024-03-01T12:00:00Z', ms: 60_000 }],
        rowsSeen: 1,
        skippedShort: 0,
        skippedOther: 0,
        filesRead: 1,
      });

    const opts: UseSpotifyHistoryImportOptions = {
      csrfToken: 'csrf-tok',
      canSendToListenbrainz: false,
      api: createFetchApi(fetchMock),
      parseFile,
    };

    let hook = renderHook(opts);
    await flushEffects();
    hook = renderHook(opts);
    hook.setSelectedSourceId('fake');
    hook = renderHook(opts);

    await hook.startImport(new File(['[]'], 'watch-history.json', { type: 'application/json' }));
    hook = renderHook(opts);
    expect(hook.phase).toEqual({
      kind: 'error',
      message: "Fake can't import YouTube Music history.",
    });
    expect(startJob).not.toHaveBeenCalled();

    await hook.startImport(makeSpotifyJsonFile(1));
    hook = renderHook(opts);
    expect(startJob).toHaveBeenCalledWith(
      'fake',
      { format: 'spotify', sendToListenbrainz: false, totalPlays: 1 },
      'csrf-tok',
    );
    expect(fetchMock.mock.calls.some((c) => String(c[0]) === '/api/taste/history-import/fake/jobs')).toBe(true);
    expect(hook.phase.kind).toBe('done');
  });
});
