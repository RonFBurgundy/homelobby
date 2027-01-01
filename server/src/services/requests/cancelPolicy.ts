import type { RequestStatus } from '@homelobby/shared';

export interface CancelDecisionInput {
  readonly isAdmin: boolean;
  readonly isOwner: boolean;
  readonly status: RequestStatus;
  /**
   * False when the fulfilment backend has no cancel/delete capability once handed off
   * (e.g. books handed to Shelfmark), blocking cancellation for every status past `pending`.
   */
  readonly backendCanStop: boolean;
}

export interface CancelDecision {
  readonly canCancel: boolean;
  /**
   * True when cancelling past `pending` deletes the upstream request record only
   * while any already-started download keeps going.
   */
  readonly cancelRemovesRecordOnly: boolean;
}

const NOT_ALLOWED: CancelDecision = {
  canCancel: false,
  cancelRemovesRecordOnly: false,
};

/**
 * Pure cancel policy shared across request sources and DELETE handlers.
 *
 * - Requester (`isOwner && !isAdmin`): cancellable only while `pending`.
 * - HomeLobby admin (`isAdmin`): cancellable for any user in any status before
 *   available (`pending`, `processing`, `downloading`, `declined`, `failed`),
 *   unless `backendCanStop` is false (blocks everything past `pending`).
 * - Never cancellable once `available` or `partially_available`.
 * - Past `pending`, cancelling removes the upstream request record only
 *   (`cancelRemovesRecordOnly: true`).
 */
export function decideCancel(input: CancelDecisionInput): CancelDecision {
  const { isAdmin, isOwner, status, backendCanStop } = input;

  switch (status) {
    case 'pending':
      return isAdmin || isOwner
        ? { canCancel: true, cancelRemovesRecordOnly: false }
        : NOT_ALLOWED;

    case 'processing':
    case 'downloading':
    case 'declined':
    case 'failed':
      if (!isAdmin || !backendCanStop) {
        return NOT_ALLOWED;
      }
      return { canCancel: true, cancelRemovesRecordOnly: true };

    case 'partially_available':
    case 'available':
      return NOT_ALLOWED;
  }
}
