import type {
  AuthUser,
  DiscoverItemEvent,
  HistoryImportBatchRequest,
  HistoryImportBatchResponse,
  HistoryImportProgress,
  HistoryImportSourceInfo,
  MusicTasteSourceInfo,
  StartHistoryImportRequest,
  StartHistoryImportResponse,
  TasteFeedbackKind,
  TasteFeedbackRequest,
  TasteFeedbackResponse,
  TasteMap,
  TasteMapTimeline,
  TasteMapWindow,
  TasteSettings,
} from '@homelobby/shared';
import {
  MusicHistoryImportError,
  MusicTasteNotFoundError,
  MusicTasteUnavailableError,
  NoMusicTasteSourceError,
  type MusicHistoryImporter,
  type MusicTasteLogger,
  type MusicTasteSource,
  type MusicTasteSourceRegistry,
} from './types.js';

const GENERIC_FAILURE = 'The taste source could not be reached right now.';

export interface MusicTasteService {
  /** Sources that are set up and hold data for `user`, in registration order. */
  sources(user: AuthUser): MusicTasteSourceInfo[];
  tasteMap(user: AuthUser, window: TasteMapWindow): Promise<TasteMap>;
  tasteMapTimeline(user: AuthUser): Promise<TasteMapTimeline>;
  tasteSettings(user: AuthUser): Promise<TasteSettings>;
  setLikedGenres(
    user: AuthUser,
    liked: readonly string[],
    hidden: readonly string[],
  ): Promise<TasteSettings>;
  feedback(user: AuthUser, request: TasteFeedbackRequest): Promise<TasteFeedbackResponse>;
  undoFeedback(user: AuthUser, kind: TasteFeedbackKind, key: string): Promise<TasteSettings>;
  /** Fire-and-forget: an upstream failure is logged and swallowed, so it never blocks the UI. */
  recordEvent(user: AuthUser, event: DiscoverItemEvent): Promise<void>;
  /** Configured sources available for `user` that support listening-history import. */
  historyImportSources(user: AuthUser): HistoryImportSourceInfo[];
  startHistoryImport(
    user: AuthUser,
    sourceId: string,
    request: StartHistoryImportRequest,
  ): Promise<StartHistoryImportResponse>;
  sendHistoryImportBatch(
    user: AuthUser,
    sourceId: string,
    jobId: string,
    request: HistoryImportBatchRequest,
  ): Promise<HistoryImportBatchResponse>;
  finishHistoryImport(
    user: AuthUser,
    sourceId: string,
    jobId: string,
  ): Promise<HistoryImportProgress>;
  getHistoryImportStatus(
    user: AuthUser,
    sourceId: string,
    jobId: string,
  ): Promise<HistoryImportProgress>;
  abortHistoryImport(
    user: AuthUser,
    sourceId: string,
    jobId: string,
  ): Promise<HistoryImportProgress>;
}

export interface CreateMusicTasteServiceOptions {
  readonly sources: MusicTasteSourceRegistry;
  readonly logger: MusicTasteLogger;
}

export function createMusicTasteService(options: CreateMusicTasteServiceOptions): MusicTasteService {
  const { sources, logger } = options;

  function available(user: AuthUser): MusicTasteSource[] {
    return sources.configured().filter((s) => s.isAvailableFor(user));
  }

  /** The named source when it is available for `user`, else the first available one. */
  function pick(user: AuthUser, sourceId?: string): MusicTasteSource {
    const candidates = available(user);
    const chosen =
      (sourceId !== undefined ? candidates.find((s) => s.id === sourceId) : undefined) ??
      candidates[0];
    if (!chosen) throw new NoMusicTasteSourceError();
    return chosen;
  }

  function pickHistoryImporter(
    user: AuthUser,
    sourceId: string,
  ): { source: MusicTasteSource; importer: MusicHistoryImporter } {
    const source = available(user).find((s) => s.id === sourceId);
    if (!source?.historyImport) throw new NoMusicTasteSourceError();
    return { source, importer: source.historyImport };
  }

  async function call<T>(source: MusicTasteSource, op: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (
        err instanceof MusicTasteUnavailableError ||
        err instanceof MusicTasteNotFoundError ||
        err instanceof MusicHistoryImportError
      ) {
        throw err;
      }
      logger.warn(
        { sourceId: source.id, op, err: err instanceof Error ? err.message : 'Unknown error' },
        'Music taste source failed',
      );
      throw new MusicTasteUnavailableError(GENERIC_FAILURE);
    }
  }

  return {
    sources: (user) => available(user).map((s) => ({ id: s.id, label: s.label })),
    tasteMap(user, window) {
      const source = pick(user);
      return call(source, 'tasteMap', () => source.tasteMap(user, window));
    },
    async tasteMapTimeline(user) {
      const source = pick(user);
      const getTimeline = source.tasteMapTimeline;
      if (!getTimeline) {
        return { months: [], genres: {}, artists: {}, builtAt: null, status: 'ready' };
      }
      return call(source, 'tasteMapTimeline', () => getTimeline.call(source, user));
    },
    tasteSettings(user) {
      const source = pick(user);
      return call(source, 'tasteSettings', () => source.tasteSettings(user));
    },
    setLikedGenres(user, liked, hidden) {
      const source = pick(user);
      return call(source, 'setLikedGenres', () => source.setLikedGenres(user, liked, hidden));
    },
    feedback(user, request) {
      const source = pick(user);
      return call(source, 'feedback', () => source.feedback(user, request));
    },
    undoFeedback(user, kind, key) {
      const source = pick(user);
      return call(source, 'undoFeedback', () => source.undoFeedback(user, kind, key));
    },
    async recordEvent(user, event) {
      const source = pick(user, event.source);
      try {
        await source.recordEvent(user, event);
      } catch (err) {
        logger.warn(
          {
            sourceId: source.id,
            row: event.row,
            event: event.event,
            err: err instanceof Error ? err.message : 'Unknown error',
          },
          'Music taste event was not recorded',
        );
      }
    },
    historyImportSources: (user) =>
      available(user).flatMap((s) =>
        s.historyImport ? [{ id: s.id, label: s.label, formats: [...s.historyImport.formats] }] : [],
      ),
    startHistoryImport(user, sourceId, request) {
      const { source, importer } = pickHistoryImporter(user, sourceId);
      const format = request.format ?? 'spotify';
      if (!importer.formats.includes(format)) {
        throw new MusicHistoryImportError(400, 'This source does not accept that kind of file');
      }
      return call(source, 'historyImport.start', () => importer.start(user, request));
    },
    sendHistoryImportBatch(user, sourceId, jobId, request) {
      const { source, importer } = pickHistoryImporter(user, sourceId);
      return call(source, 'historyImport.sendBatch', () =>
        importer.sendBatch(user, jobId, request),
      );
    },
    finishHistoryImport(user, sourceId, jobId) {
      const { source, importer } = pickHistoryImporter(user, sourceId);
      return call(source, 'historyImport.finish', () => importer.finish(user, jobId));
    },
    getHistoryImportStatus(user, sourceId, jobId) {
      const { source, importer } = pickHistoryImporter(user, sourceId);
      return call(source, 'historyImport.status', () => importer.status(user, jobId));
    },
    abortHistoryImport(user, sourceId, jobId) {
      const { source, importer } = pickHistoryImporter(user, sourceId);
      return call(source, 'historyImport.abort', () => importer.abort(user, jobId));
    },
  };
}
