import type { AdminNotificationDefault, AdminNotificationDefaults } from '@homelobby/shared';

/** A save in flight: the value asked for (null = reset) and the order the request was sent in. */
export interface PendingDefault {
  readonly email: boolean | null;
  readonly seq: number;
}

export interface NotificationDefaultsState {
  /** Last data the server confirmed; null until the first load. */
  readonly data: AdminNotificationDefaults | null;
  readonly pending: Readonly<Record<string, PendingDefault>>;
  /** Send order of the newest response applied as a whole list. */
  readonly appliedSeq: number;
  /** Failure message per source. */
  readonly errors: Readonly<Record<string, string>>;
}

export type NotificationDefaultsAction =
  | { readonly type: 'loaded'; readonly data: AdminNotificationDefaults }
  | { readonly type: 'started'; readonly source: string; readonly email: boolean | null; readonly seq: number }
  | { readonly type: 'succeeded'; readonly source: string; readonly data: AdminNotificationDefaults }
  | { readonly type: 'failed'; readonly source: string; readonly message: string };

export const INITIAL_NOTIFICATION_DEFAULTS_STATE: NotificationDefaultsState = {
  data: null,
  pending: {},
  appliedSeq: 0,
  errors: {},
};

function omit<T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> {
  const next: Record<string, T> = { ...record };
  delete next[key];
  return next;
}

/**
 * Pure state machine behind the notification switches. Saving one row never touches another:
 * a response replaces the whole list only when it was sent after the last one applied; an older
 * one only supplies the row it changed. A row that is still saving shows the value asked for.
 */
export function notificationDefaultsReducer(
  state: NotificationDefaultsState,
  action: NotificationDefaultsAction,
): NotificationDefaultsState {
  switch (action.type) {
    case 'loaded':
      return { ...state, data: action.data };
    case 'started':
      return {
        ...state,
        errors: omit(state.errors, action.source),
        pending: { ...state.pending, [action.source]: { email: action.email, seq: action.seq } },
      };
    case 'succeeded': {
      const sent = state.pending[action.source];
      const pending = omit(state.pending, action.source);
      if (!sent || !state.data) {
        return { ...state, pending, data: action.data };
      }
      if (sent.seq > state.appliedSeq) {
        return { ...state, pending, data: action.data, appliedSeq: sent.seq };
      }
      const row = action.data.sources.find((item) => item.source === action.source);
      const sources = row
        ? state.data.sources.map((item) => (item.source === action.source ? row : item))
        : state.data.sources;
      return {
        ...state,
        pending,
        data: { emailConfigured: state.data.emailConfigured, sources },
      };
    }
    case 'failed':
      return {
        ...state,
        pending: omit(state.pending, action.source),
        errors: { ...state.errors, [action.source]: action.message },
      };
  }
}

/** What a switch shows now: the requested value while saving, else the saved one. */
export function displayedEmail(state: NotificationDefaultsState, item: AdminNotificationDefault): boolean {
  const sent = state.pending[item.source];
  if (!sent) return item.email;
  return sent.email ?? item.fallback;
}

export function isSaving(state: NotificationDefaultsState, source: string): boolean {
  return state.pending[source] !== undefined;
}
