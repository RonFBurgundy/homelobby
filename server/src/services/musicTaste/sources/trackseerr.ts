import type { AuthUser } from '@homelobby/shared';
import type { MusicRequestProvider } from '../../../providers/index.js';
import { TrackseerrHttpError } from '../../../providers/trackseerr.js';
import {
  MusicHistoryImportError,
  MusicTasteNotFoundError,
  MusicTasteUnavailableError,
  type MusicTasteSource,
} from '../types.js';

const UNAVAILABLE = 'TrackSeerr could not be reached right now.';

const HISTORY_IMPORT_ERRORS: Readonly<Record<number, readonly [409 | 429 | 403 | 400, string]>> = {
  409: [409, 'An import is already running. Wait for it to finish, then try again.'],
  429: [429, "You've reached today's import limit. Try again tomorrow."],
  403: [403, "This music server doesn't accept changes right now."],
  400: [400, 'The music server refused this batch.'],
};

const HISTORY_IMPORT_UNREACHABLE = 'The music server could not be reached right now.';

/** Maps upstream TrackSeerr failures to fixed user-facing history-import messages. */
async function guardHistoryImport<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof TrackseerrHttpError) {
      const mapped = HISTORY_IMPORT_ERRORS[err.status];
      if (mapped) {
        throw new MusicHistoryImportError(mapped[0], mapped[1]);
      }
    }
    throw new MusicHistoryImportError(502, HISTORY_IMPORT_UNREACHABLE);
  }
}

/** Turns an upstream failure into fixed user-facing text; the upstream body never leaves. */
async function guard<T>(run: () => Promise<T>, notFoundOn404 = false): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (notFoundOn404 && err instanceof TrackseerrHttpError && err.status === 404) {
      throw new MusicTasteNotFoundError();
    }
    throw new MusicTasteUnavailableError(UNAVAILABLE);
  }
}

const LETTER_FOLD: Readonly<Record<string, string>> = {
  Ø: 'O', Æ: 'AE', Œ: 'OE', Đ: 'D', Ð: 'D', Ł: 'L', Þ: 'TH',
  ø: 'o', æ: 'ae', œ: 'oe', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ß: 'ss',
};

/** TrackSeerr's `genre_key`: accent-folded, lowercase, `-`/`_`/`/` as spaces, whitespace collapsed. */
export function trackseerrGenreKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ØÆŒĐÐŁÞøæœđðłþß]/g, (ch) => LETTER_FOLD[ch] ?? ch)
    .toLowerCase()
    .replace(/[-_/]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

/**
 * TrackSeerr's per-user taste: the map, liked/hidden genres, "more like this" feedback and the
 * Discover event log. Every call acts as the viewer, so TrackSeerr scopes the data to them.
 */
export function createTrackseerrMusicTasteSource(trackseerr: MusicRequestProvider): MusicTasteSource {
  return {
    id: 'trackseerr',
    label: 'TrackSeerr',
    isConfigured: () => trackseerr.isConfigured,
    isAvailableFor: (user: AuthUser) => trackseerr.isConfigured && trackseerr.isTasteAvailableFor(user),
    tasteMap: (user, window) => guard(() => trackseerr.getTasteMap(user, window)),
    tasteMapTimeline: (user) => guard(() => trackseerr.getTasteMapTimeline(user)),
    tasteSettings: (user) => guard(() => trackseerr.getTasteSettings(user)),
    setLikedGenres: (user, liked, hidden) =>
      guard(() => trackseerr.putTasteGenres(user, liked, hidden)),
    feedback: (user, request) => guard(() => trackseerr.postTasteFeedback(user, request)),
    undoFeedback: (user, kind, key) =>
      guard(
        () =>
          trackseerr.deleteTasteFeedback(
            user,
            kind,
            kind === 'hide_genre' || kind === 'like_genre' ? trackseerrGenreKey(key) : key,
          ),
        true,
      ),
    // TrackSeerr's discover-events endpoint also writes its Hidden gems log when the row is
    // `gems`, so one call is enough (its own UI makes the same single call).
    recordEvent: (user, event) =>
      trackseerr.postDiscoverEvent(user, { row: event.row, artist: event.artist, event: event.event }),
    historyImport: {
      formats: ['spotify', 'ytmusic'],
      start: (user, request) =>
        guardHistoryImport(() => trackseerr.startHistoryImport(user, request)),
      sendBatch: (user, jobId, request) =>
        guardHistoryImport(() => trackseerr.sendHistoryImportBatch(user, jobId, request)),
      finish: (user, jobId) => guardHistoryImport(() => trackseerr.finishHistoryImport(user, jobId)),
      status: (user, jobId) =>
        guardHistoryImport(() => trackseerr.getHistoryImportStatus(user, jobId)),
      abort: (user, jobId) => guardHistoryImport(() => trackseerr.abortHistoryImport(user, jobId)),
    },
  };
}
