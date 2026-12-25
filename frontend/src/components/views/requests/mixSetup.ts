import type { MusicMixErrorCode } from '@homelobby/shared';

/** The server's stable error code when a mix has no listening history to draw on. */
export const NO_HISTORY_CODE: MusicMixErrorCode = 'insufficient_history';

/** True when a mix failed for lack of listening history, so the setup prompt applies. */
export function needsListeningHistory(code: MusicMixErrorCode | null | undefined): boolean {
  return code === NO_HISTORY_CODE;
}
