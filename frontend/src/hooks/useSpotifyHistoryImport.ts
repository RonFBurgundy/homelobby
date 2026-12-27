import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  HistoryFormat,
  HistoryImportBatchRequest,
  HistoryImportBatchResponse,
  HistoryImportProgress,
  HistoryImportSourceInfo,
  HistoryImportSourcesResponse,
  StartHistoryImportRequest,
  StartHistoryImportResponse,
} from '@homelobby/shared';
import { batchPlays, parseHistoryFile, type ParseProgress, type ParsedHistory } from '../lib/spotifyHistoryParse';
import {
  abortHistoryImport,
  fetchHistoryImportSources,
  fetchHistoryImportStatus,
  finishHistoryImport,
  sendHistoryImportPlays,
  startHistoryImport,
} from '../services/musicTasteApi';

export const HISTORY_IMPORT_POLL_MS = 2000;

export type HistoryImportPhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'reading'; readonly filesRead: number; readonly playsFound: number }
  | { readonly kind: 'sending'; readonly batchIndex: number; readonly totalBatches: number }
  | { readonly kind: 'finishing'; readonly imported: number; readonly totalPlays: number }
  | {
      readonly kind: 'done';
      readonly format: HistoryFormat;
      readonly imported: number;
      readonly sentToListenbrainz: number;
      readonly duplicates: number;
      readonly skippedShort: number;
      readonly listenbrainzRequested: boolean;
    }
  | { readonly kind: 'empty'; readonly format: HistoryFormat; readonly skippedShort: number }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'error'; readonly message: string };

export interface HistoryImportApi {
  readonly fetchSources: () => Promise<HistoryImportSourcesResponse>;
  readonly startJob: (
    sourceId: string,
    request: StartHistoryImportRequest,
    csrfToken: string,
  ) => Promise<StartHistoryImportResponse>;
  readonly sendPlays: (
    sourceId: string,
    jobId: string,
    request: HistoryImportBatchRequest,
    csrfToken: string,
  ) => Promise<HistoryImportBatchResponse>;
  readonly finishJob: (
    sourceId: string,
    jobId: string,
    csrfToken: string,
  ) => Promise<HistoryImportProgress>;
  readonly abortJob: (
    sourceId: string,
    jobId: string,
    csrfToken: string,
  ) => Promise<HistoryImportProgress>;
  readonly getStatus: (sourceId: string, jobId: string) => Promise<HistoryImportProgress>;
}

const DEFAULT_API: HistoryImportApi = {
  fetchSources: () => fetchHistoryImportSources(),
  startJob: (sourceId, request, csrfToken) => startHistoryImport(sourceId, request, csrfToken),
  sendPlays: (sourceId, jobId, request, csrfToken) =>
    sendHistoryImportPlays(sourceId, jobId, request, csrfToken),
  finishJob: (sourceId, jobId, csrfToken) => finishHistoryImport(sourceId, jobId, csrfToken),
  abortJob: (sourceId, jobId, csrfToken) => abortHistoryImport(sourceId, jobId, csrfToken),
  getStatus: (sourceId, jobId) => fetchHistoryImportStatus(sourceId, jobId),
};

export interface UseSpotifyHistoryImportOptions {
  readonly csrfToken: string | null;
  readonly canSendToListenbrainz: boolean;
  readonly api?: HistoryImportApi;
  readonly parseFile?: (file: File, onProgress: (p: ParseProgress) => void) => Promise<ParsedHistory>;
  readonly pollIntervalMs?: number;
}

export interface UseSpotifyHistoryImportResult {
  readonly sources: readonly HistoryImportSourceInfo[];
  readonly sourcesLoaded: boolean;
  readonly selectedSourceId: string;
  readonly setSelectedSourceId: (sourceId: string) => void;
  readonly sendToListenbrainz: boolean;
  readonly setSendToListenbrainz: (checked: boolean) => void;
  readonly phase: HistoryImportPhase;
  readonly busy: boolean;
  readonly startImport: (file: File) => Promise<void>;
  readonly cancelImport: () => void;
}

interface ActiveJob {
  readonly sourceId: string;
  readonly jobId: string;
  readonly csrfToken: string;
}

function warnAbort(err: unknown): void {
  console.warn('Could not abort history import job', err instanceof Error ? err.message : err);
}

export function isImportBusy(phase: HistoryImportPhase): boolean {
  return phase.kind === 'reading' || phase.kind === 'sending' || phase.kind === 'finishing';
}

/** Manages Spotify export parsing, batched upload with single retry, status polling, and abort on cancel/unmount. */
export function useSpotifyHistoryImport({
  csrfToken,
  canSendToListenbrainz,
  api = DEFAULT_API,
  parseFile = parseHistoryFile,
  pollIntervalMs = HISTORY_IMPORT_POLL_MS,
}: UseSpotifyHistoryImportOptions): UseSpotifyHistoryImportResult {
  const [sources, setSources] = useState<readonly HistoryImportSourceInfo[]>([]);
  const [sourcesLoaded, setSourcesLoaded] = useState<boolean>(false);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('');
  const [sendToListenbrainz, setSendToListenbrainz] = useState<boolean>(false);
  const [phase, setPhase] = useState<HistoryImportPhase>({ kind: 'idle' });

  const unmountedRef = useRef<boolean>(false);
  const cancelledRef = useRef<boolean>(false);
  const runSeqRef = useRef<number>(0);
  const activeJobRef = useRef<ActiveJob | null>(null);
  const cancelSleepRef = useRef<(() => void) | null>(null);
  const phaseRef = useRef<HistoryImportPhase>(phase);
  phaseRef.current = phase;

  const clearSleep = useCallback((): void => {
    cancelSleepRef.current?.();
    cancelSleepRef.current = null;
  }, []);

  const sleepPoll = useCallback((): Promise<void> => {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        cancelSleepRef.current = null;
        resolve();
      }, pollIntervalMs);
      cancelSleepRef.current = () => {
        clearTimeout(timer);
        cancelSleepRef.current = null;
        resolve();
      };
    });
  }, [pollIntervalMs]);

  useEffect(() => {
    let cancelled = false;
    api
      .fetchSources()
      .then((res) => {
        if (cancelled) return;
        setSources(res.sources);
        setSelectedSourceId((prev) =>
          res.sources.some((s) => s.id === prev) ? prev : (res.sources[0]?.id ?? ''),
        );
        setSourcesLoaded(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn('Could not load history import sources', err instanceof Error ? err.message : err);
        setSources([]);
        setSourcesLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      clearSleep();
      const active = activeJobRef.current;
      if (active) {
        activeJobRef.current = null;
        void api.abortJob(active.sourceId, active.jobId, active.csrfToken).catch(warnAbort);
      }
    };
  }, [api, clearSleep]);

  const cancelImport = useCallback((): void => {
    cancelledRef.current = true;
    clearSleep();
    const active = activeJobRef.current;
    if (active) {
      activeJobRef.current = null;
      void api.abortJob(active.sourceId, active.jobId, active.csrfToken).catch(warnAbort);
    }
    setPhase({ kind: 'cancelled' });
  }, [api, clearSleep]);

  const startImport = useCallback(
    async (file: File): Promise<void> => {
      if (!csrfToken || !selectedSourceId || isImportBusy(phaseRef.current)) {
        return;
      }
      const runId = ++runSeqRef.current;
      cancelledRef.current = false;
      const isStopped = (): boolean =>
        unmountedRef.current || cancelledRef.current || runSeqRef.current !== runId;

      const sourceId = selectedSourceId;
      const lbRequested = canSendToListenbrainz && sendToListenbrainz;
      setPhase({ kind: 'reading', filesRead: 0, playsFound: 0 });

      try {
        const parsed = await parseFile(file, (progress) => {
          if (!isStopped()) {
            setPhase({ kind: 'reading', filesRead: progress.filesRead, playsFound: progress.playsFound });
          }
        });
        if (isStopped()) return;

        const selectedSource = sources.find((s) => s.id === sourceId);
        if (selectedSource && !selectedSource.formats.includes(parsed.service)) {
          const formatLabel = parsed.service === 'ytmusic' ? 'YouTube Music' : 'Spotify';
          setPhase({
            kind: 'error',
            message: `${selectedSource.label} can't import ${formatLabel} history.`,
          });
          return;
        }

        if (parsed.plays.length === 0) {
          setPhase({ kind: 'empty', format: parsed.service, skippedShort: parsed.skippedShort });
          return;
        }

        const batches = batchPlays(parsed.plays);
        const { jobId } = await api.startJob(
          sourceId,
          { format: parsed.service, sendToListenbrainz: lbRequested, totalPlays: parsed.plays.length },
          csrfToken,
        );

        if (isStopped()) {
          void api.abortJob(sourceId, jobId, csrfToken).catch(warnAbort);
          return;
        }
        activeJobRef.current = { sourceId, jobId, csrfToken };

        for (let batchNo = 0; batchNo < batches.length; batchNo += 1) {
          if (isStopped()) return;
          const batch = batches[batchNo];
          if (!batch) continue;
          setPhase({ kind: 'sending', batchIndex: batchNo + 1, totalBatches: batches.length });

          let attempt = 0;
          while (true) {
            try {
              await api.sendPlays(sourceId, jobId, { plays: batch, batchNo }, csrfToken);
              break;
            } catch (err: unknown) {
              attempt += 1;
              if (isStopped() || attempt >= 2) {
                throw err;
              }
            }
          }
        }

        if (isStopped()) return;
        setPhase({ kind: 'finishing', imported: 0, totalPlays: parsed.plays.length });
        let progress = await api.finishJob(sourceId, jobId, csrfToken);
        if (isStopped()) return;

        while (progress.status !== 'completed' && progress.status !== 'failed') {
          setPhase({
            kind: 'finishing',
            imported: progress.imported,
            totalPlays: progress.totalPlays || parsed.plays.length,
          });
          await sleepPoll();
          if (isStopped()) return;
          progress = await api.getStatus(sourceId, jobId);
          if (isStopped()) return;
        }

        activeJobRef.current = null;
        if (progress.status === 'completed') {
          setPhase({
            kind: 'done',
            format: parsed.service,
            imported: progress.imported,
            sentToListenbrainz: progress.sentToListenbrainz,
            duplicates: progress.duplicates,
            skippedShort: parsed.skippedShort + progress.skippedShort,
            listenbrainzRequested: lbRequested,
          });
        } else {
          setPhase({ kind: 'error', message: progress.message ?? 'Import failed.' });
        }
      } catch (err: unknown) {
        if (isStopped()) return;
        const active = activeJobRef.current;
        if (active) {
          activeJobRef.current = null;
          void api.abortJob(active.sourceId, active.jobId, active.csrfToken).catch(warnAbort);
        }
        const message =
          err instanceof Error && err.message.trim().length > 0 ? err.message : 'Import failed.';
        setPhase({ kind: 'error', message });
      }
    },
    [api, canSendToListenbrainz, csrfToken, parseFile, selectedSourceId, sendToListenbrainz, sleepPoll, sources],
  );

  return {
    sources,
    sourcesLoaded,
    selectedSourceId,
    setSelectedSourceId,
    sendToListenbrainz,
    setSendToListenbrainz,
    phase,
    busy: isImportBusy(phase),
    startImport,
    cancelImport,
  };
}
