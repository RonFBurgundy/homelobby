import type { MediaAvailabilityStatus, RequestStatus } from '@homelobby/shared';

import type { LedState } from './StatusLed';

export type StatusTone = 'success' | 'info' | 'attention' | 'error' | 'neutral' | 'off';

export const STATUS_TONE_CLASSES: Record<StatusTone, string> = {
  success: 'border-status-success/40 bg-status-success/10 text-status-success',
  info: 'border-status-info/40 bg-status-info/10 text-status-info',
  attention: 'border-amber/40 bg-amber/10 text-amber',
  error: 'border-status-error/40 bg-status-error/10 text-status-error',
  neutral: 'border-line bg-elevated text-ink-secondary',
  off: 'border-line bg-transparent text-ink-muted',
};

export function toneForRequestStatus(status: RequestStatus): StatusTone {
  switch (status) {
    case 'pending':
    case 'partially_available':
      return 'attention';
    case 'processing':
    case 'downloading':
      return 'info';
    case 'available':
      return 'success';
    case 'declined':
    case 'failed':
      return 'error';
  }
}

export function toneForIssueStatus(status: string): StatusTone {
  switch (status.toLowerCase()) {
    case 'resolved':
    case 'closed':
      return 'success';
    case 'open':
      return 'attention';
    default:
      return 'neutral';
  }
}

/** Seerr media availability; `null` when the status is unknown and no chip should show. */
export function toneForMediaAvailability(status: MediaAvailabilityStatus): StatusTone | null {
  switch (status) {
    case 'available':
      return 'success';
    case 'processing':
      return 'info';
    case 'partially_available':
    case 'pending':
      return 'attention';
    case 'unknown':
      return null;
  }
}

/** TrackSeerr music item status strings; `null` when unrecognised (no chip). */
export function toneForMusicItemStatus(status: string): StatusTone | null {
  switch (status.toLowerCase()) {
    case 'available':
    case 'in_library':
      return 'success';
    case 'processing':
    case 'monitored':
    case 'collecting':
      return 'info';
    case 'requested':
    case 'pending':
    case 'approved':
    case 'partial':
      return 'attention';
    default:
      return null;
  }
}

export function ledForRequestStatus(status: RequestStatus): LedState {
  switch (status) {
    case 'pending':
      return 'pending';
    case 'processing':
    case 'downloading':
      return 'processing';
    case 'partially_available':
      return 'partial';
    case 'available':
      return 'available';
    case 'declined':
    case 'failed':
      return 'failed';
  }
}

/** Seerr media availability; `null` when unknown and no LED should show. */
export function ledForMediaAvailability(status: MediaAvailabilityStatus): LedState | null {
  switch (status) {
    case 'available':
      return 'available';
    case 'partially_available':
      return 'partial';
    case 'processing':
      return 'processing';
    case 'pending':
      return 'pending';
    case 'unknown':
      return null;
  }
}

/** TrackSeerr music item status strings; `null` when unrecognised (no LED). */
export function ledForMusicItemStatus(status: string): LedState | null {
  switch (status.toLowerCase()) {
    case 'available':
    case 'in_library':
      return 'available';
    case 'partial':
      return 'partial';
    case 'processing':
    case 'monitored':
    case 'collecting':
      return 'processing';
    case 'requested':
    case 'pending':
    case 'approved':
      return 'pending';
    default:
      return null;
  }
}
