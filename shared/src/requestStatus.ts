import { z } from 'zod';

export const RequestStatusSchema = z.enum([
  'pending',
  'processing',
  'downloading',
  'partially_available',
  'available',
  'declined',
  'failed',
]);
export type RequestStatus = z.infer<typeof RequestStatusSchema>;

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  pending: 'Pending',
  processing: 'Processing',
  downloading: 'Downloading',
  partially_available: 'Partially available',
  available: 'Available',
  declined: 'Declined',
  failed: 'Failed',
};

/** True while a request is still moving towards availability. */
export function isOpenRequestStatus(status: RequestStatus): boolean {
  return (
    status === 'pending' ||
    status === 'processing' ||
    status === 'downloading' ||
    status === 'partially_available'
  );
}

/** Roll a set of member statuses up into one status. Empty input is pending. */
export function aggregateRequestStatus(statuses: readonly RequestStatus[]): RequestStatus {
  if (statuses.length === 0) return 'pending';
  if (statuses.every((s) => s === 'available')) return 'available';
  if (statuses.some((s) => s === 'downloading')) return 'downloading';
  if (statuses.some((s) => s === 'processing')) return 'processing';
  if (statuses.some((s) => s === 'available' || s === 'partially_available')) {
    return 'partially_available';
  }
  if (statuses.every((s) => s === 'declined' || s === 'failed')) {
    return statuses.some((s) => s === 'declined') ? 'declined' : 'failed';
  }
  return 'pending';
}

export interface RequestStatusMapper<Raw> {
  /** Lowercase slug identifying the integration. */
  readonly integration: string;
  toStatus(raw: Raw): RequestStatus;
}

export interface RequestStatusRegistry {
  register<Raw>(mapper: RequestStatusMapper<Raw>): void;
  has(integration: string): boolean;
  get<Raw>(integration: string): RequestStatusMapper<Raw> | undefined;
  /** Map a raw integration status; throws when the integration is not registered. */
  map<Raw>(integration: string, raw: Raw): RequestStatus;
}

const INTEGRATION_SLUG_RE = /^[a-z][a-z0-9-]*$/;

export function createRequestStatusRegistry(): RequestStatusRegistry {
  const mappers = new Map<string, RequestStatusMapper<never>>();
  return {
    register<Raw>(mapper: RequestStatusMapper<Raw>): void {
      if (!INTEGRATION_SLUG_RE.test(mapper.integration)) {
        throw new Error(`Invalid request status integration slug: "${mapper.integration}"`);
      }
      if (mappers.has(mapper.integration)) {
        throw new Error(`Request status mapper already registered: "${mapper.integration}"`);
      }
      mappers.set(mapper.integration, mapper as unknown as RequestStatusMapper<never>);
    },
    has(integration: string): boolean {
      return mappers.has(integration);
    },
    get<Raw>(integration: string): RequestStatusMapper<Raw> | undefined {
      return mappers.get(integration) as unknown as RequestStatusMapper<Raw> | undefined;
    },
    map<Raw>(integration: string, raw: Raw): RequestStatus {
      const mapper = mappers.get(integration) as unknown as RequestStatusMapper<Raw> | undefined;
      if (mapper === undefined) {
        throw new Error(`No request status mapper registered for "${integration}"`);
      }
      return mapper.toStatus(raw);
    },
  };
}

export interface SeerrRawRequestStatus {
  readonly status: string;
  readonly mediaStatus: string;
}

const seerrMapper: RequestStatusMapper<SeerrRawRequestStatus> = {
  integration: 'seerr',
  toStatus({ status, mediaStatus }) {
    if (mediaStatus === 'available' || status === 'completed') return 'available';
    if (mediaStatus === 'partially_available') return 'partially_available';
    if (status === 'declined') return 'declined';
    if (status === 'failed') return 'failed';
    if (status === 'approved' || mediaStatus === 'processing') return 'processing';
    return 'pending';
  },
};

/** Ombi tracks approval, availability and denial as flags; `partlyAvailable` is true when some episodes are in. */
export interface OmbiRawRequestStatus {
  readonly approved: boolean;
  readonly available: boolean;
  readonly denied: boolean;
  readonly partlyAvailable?: boolean;
}

const ombiMapper: RequestStatusMapper<OmbiRawRequestStatus> = {
  integration: 'ombi',
  toStatus({ approved, available, denied, partlyAvailable }) {
    if (available) return 'available';
    if (denied) return 'declined';
    if (partlyAvailable === true) return 'partially_available';
    if (approved) return 'processing';
    return 'pending';
  },
};

const TRACKSEERR_AVAILABLE = new Set(['available', 'completed', 'downloaded', 'imported', 'fulfilled']);
const TRACKSEERR_PROCESSING = new Set([
  'processing',
  'approved',
  'queued',
  'searching',
  'grabbing',
  'monitored',
]);
const TRACKSEERR_FAILED = new Set(['failed', 'error']);
const TRACKSEERR_DECLINED = new Set(['declined', 'rejected', 'denied', 'cancelled', 'canceled']);

const trackseerrMapper: RequestStatusMapper<string> = {
  integration: 'trackseerr',
  toStatus(raw) {
    const s = raw.trim().toLowerCase();
    if (TRACKSEERR_AVAILABLE.has(s)) return 'available';
    if (s === 'downloading') return 'downloading';
    if (TRACKSEERR_PROCESSING.has(s)) return 'processing';
    if (TRACKSEERR_FAILED.has(s)) return 'failed';
    if (TRACKSEERR_DECLINED.has(s)) return 'declined';
    return 'pending';
  },
};

export type BookRawRequestStatus = 'pending' | 'approved' | 'rejected' | 'available';

const booksMapper: RequestStatusMapper<BookRawRequestStatus> = {
  integration: 'books',
  toStatus(raw) {
    switch (raw) {
      case 'available':
        return 'available';
      case 'approved':
        return 'processing';
      case 'rejected':
        return 'declined';
      case 'pending':
        return 'pending';
    }
  },
};

/** The single registration point for built-in integrations. */
export function createDefaultRequestStatusRegistry(): RequestStatusRegistry {
  const registry = createRequestStatusRegistry();
  registry.register(seerrMapper);
  registry.register(trackseerrMapper);
  registry.register(ombiMapper);
  registry.register(booksMapper);
  return registry;
}
