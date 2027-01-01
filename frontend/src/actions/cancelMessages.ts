/** Shown on a cancel control when the server says only HomeLobby's record can be removed. */
export const CANCEL_RECORD_ONLY_NOTE = 'Removes the request. A download already started keeps going.';

/** Success toast for a cancel, worded by what the server can actually stop. */
export function cancelSuccessMessage(removesRecordOnly: boolean | undefined): string {
  return removesRecordOnly === true ? 'Request removed.' : 'Request cancelled.';
}
