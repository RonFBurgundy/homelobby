import type {
  AuthUser,
  DiscoverItemEvent,
  HistoryFormat,
  HistoryImportBatchRequest,
  HistoryImportBatchResponse,
  HistoryImportProgress,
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

export interface MusicTasteLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

/**
 * Thrown by a source that cannot answer right now. `reason` is shown to users, so it is fixed
 * text written by the adapter, never an upstream response body.
 */
export class MusicTasteUnavailableError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = 'MusicTasteUnavailableError';
    this.reason = reason;
  }
}

/** The source has nothing for what was asked (for example, undoing feedback that is not there). */
export class MusicTasteNotFoundError extends Error {
  constructor(message = 'Not found') {
    super(message);
    this.name = 'MusicTasteNotFoundError';
  }
}

/** No registered source is set up for this user. */
export class NoMusicTasteSourceError extends Error {
  constructor() {
    super('No taste source is set up');
    this.name = 'NoMusicTasteSourceError';
  }
}

export type MusicHistoryImportErrorStatus = 409 | 429 | 403 | 400 | 502;

/**
 * Thrown when a history import operation fails. `reason` is fixed user-facing text, never an
 * upstream response body.
 */
export class MusicHistoryImportError extends Error {
  readonly status: MusicHistoryImportErrorStatus;
  readonly reason: string;
  constructor(status: MusicHistoryImportErrorStatus, reason: string) {
    super(reason);
    this.name = 'MusicHistoryImportError';
    this.status = status;
    this.reason = reason;
  }
}

/** Optional capability for a taste source that accepts compact listening-history imports. */
export interface MusicHistoryImporter {
  readonly formats: readonly HistoryFormat[];
  start(user: AuthUser, request: StartHistoryImportRequest): Promise<StartHistoryImportResponse>;
  sendBatch(
    user: AuthUser,
    jobId: string,
    request: HistoryImportBatchRequest,
  ): Promise<HistoryImportBatchResponse>;
  finish(user: AuthUser, jobId: string): Promise<HistoryImportProgress>;
  status(user: AuthUser, jobId: string): Promise<HistoryImportProgress>;
  abort(user: AuthUser, jobId: string): Promise<HistoryImportProgress>;
}

/**
 * A service that knows a user's listening taste and can show it as a map, take "more of this /
 * less of that" feedback, and learn from what they do with Discover cards (TrackSeerr, ...).
 * Adding one means writing this and registering it from a descriptor's `register.musicTaste`
 * hook; the service, routes and UI never change.
 */
export interface MusicTasteSource {
  /** Slug, unique across the registry. */
  readonly id: string;
  readonly label: string;
  isConfigured(): boolean;
  /** Whether this source holds data for `user` (for example, the user is linked to it). */
  isAvailableFor(user: AuthUser): boolean;
  tasteMap(user: AuthUser, window: TasteMapWindow): Promise<TasteMap>;
  tasteMapTimeline?(user: AuthUser): Promise<TasteMapTimeline>;
  tasteSettings(user: AuthUser): Promise<TasteSettings>;
  setLikedGenres(
    user: AuthUser,
    liked: readonly string[],
    hidden: readonly string[],
  ): Promise<TasteSettings>;
  feedback(user: AuthUser, request: TasteFeedbackRequest): Promise<TasteFeedbackResponse>;
  undoFeedback(user: AuthUser, kind: TasteFeedbackKind, key: string): Promise<TasteSettings>;
  /** Reports a Discover card view or tap. Throws on failure; the service decides to ignore it. */
  recordEvent(user: AuthUser, event: DiscoverItemEvent): Promise<void>;
  readonly historyImport?: MusicHistoryImporter;
}

export interface MusicTasteSourceRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: MusicTasteSource): void;
  list(): readonly MusicTasteSource[];
  /** Configured sources only. */
  configured(): readonly MusicTasteSource[];
}

export type { MusicTasteSourceInfo };
