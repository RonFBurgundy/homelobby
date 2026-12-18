import type { AdminFeatureItem } from '@homelobby/shared';

/** A save in flight: the value the admin asked for and the order the request was sent in. */
export interface PendingSwitch {
  readonly enabled: boolean;
  readonly seq: number;
}

export interface FeatureSwitchState {
  /** Last list the server confirmed; null until the first load. */
  readonly features: readonly AdminFeatureItem[] | null;
  readonly pending: Readonly<Record<string, PendingSwitch>>;
  /** Send order of the newest response applied as a whole list. */
  readonly appliedSeq: number;
  readonly error: string | null;
}

export type FeatureSwitchAction =
  | { readonly type: 'loaded'; readonly features: readonly AdminFeatureItem[] }
  | { readonly type: 'started'; readonly id: string; readonly enabled: boolean; readonly seq: number }
  | { readonly type: 'succeeded'; readonly id: string; readonly features: readonly AdminFeatureItem[] }
  | { readonly type: 'failed'; readonly id: string; readonly message: string };

export const INITIAL_FEATURE_SWITCH_STATE: FeatureSwitchState = {
  features: null,
  pending: {},
  appliedSeq: 0,
  error: null,
};

function without(
  pending: Readonly<Record<string, PendingSwitch>>,
  id: string,
): Readonly<Record<string, PendingSwitch>> {
  const next: Record<string, PendingSwitch> = { ...pending };
  delete next[id];
  return next;
}

/**
 * Pure state machine behind the Features switches. Saving one switch never touches another:
 * a response only replaces the whole list when it was sent after the last one applied, and
 * a switch that is still saving keeps showing the value the admin asked for.
 */
export function featureSwitchReducer(
  state: FeatureSwitchState,
  action: FeatureSwitchAction,
): FeatureSwitchState {
  switch (action.type) {
    case 'loaded':
      return { ...state, features: action.features };
    case 'started':
      return {
        ...state,
        error: null,
        pending: { ...state.pending, [action.id]: { enabled: action.enabled, seq: action.seq } },
      };
    case 'succeeded': {
      const sent = state.pending[action.id];
      const pending = without(state.pending, action.id);
      if (!sent || !state.features) {
        return { ...state, pending, features: action.features };
      }
      if (sent.seq > state.appliedSeq) {
        return { ...state, pending, features: action.features, appliedSeq: sent.seq };
      }
      // An older response than one already applied: only trust the row this request changed.
      const row = action.features.find((item) => item.id === action.id);
      const features = row
        ? state.features.map((item) => (item.id === action.id ? row : item))
        : state.features;
      return { ...state, pending, features };
    }
    case 'failed':
      return { ...state, pending: without(state.pending, action.id), error: action.message };
  }
}

/** What a switch shows right now: the requested value while saving, else the saved one. */
export function displayedEnabled(state: FeatureSwitchState, item: AdminFeatureItem): boolean {
  if (!item.configured) {
    return false;
  }
  return state.pending[item.id]?.enabled ?? item.enabled;
}
