import type {
  AuthUser,
  DiscoverItemEvent,
  MusicTasteSourceInfo,
  TasteFeedbackKind,
  TasteFeedbackRequest,
  TasteFeedbackResponse,
  TasteMap,
  TasteMapWindow,
  TasteSettings,
} from '@homelobby/shared';
import {
  MusicTasteNotFoundError,
  MusicTasteUnavailableError,
  NoMusicTasteSourceError,
  type MusicTasteLogger,
  type MusicTasteSource,
  type MusicTasteSourceRegistry,
} from './types.js';

const GENERIC_FAILURE = 'The taste source could not be reached right now.';

export interface MusicTasteService {
  /** Sources that are set up and hold data for `user`, in registration order. */
  sources(user: AuthUser): MusicTasteSourceInfo[];
  tasteMap(user: AuthUser, window: TasteMapWindow): Promise<TasteMap>;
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

  async function call<T>(source: MusicTasteSource, op: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (
        err instanceof MusicTasteUnavailableError ||
        err instanceof MusicTasteNotFoundError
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
  };
}
