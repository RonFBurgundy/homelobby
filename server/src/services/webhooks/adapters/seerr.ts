import { createDefaultRequestStatusRegistry } from '@homelobby/shared';
import { z } from 'zod';
import type { WatchedRequest } from '../../requests/types.js';
import type { WebhookAdapter } from '../types.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

/** Seerr cannot send an `undefined`; unset template variables arrive as empty strings. */
const text = (max: number) => z.string().max(max).optional();

const SeerrPayloadSchema = z.object({
  notification_type: z.string().min(1).max(64),
  subject: text(300),
  media: z
    .object({
      media_type: text(32),
      tmdbId: text(32),
      status: text(64),
    })
    .partial()
    .optional(),
  request: z
    .object({
      request_id: z.string().regex(/^\d{1,12}$/),
      requestedBy_username: text(200),
      requestedBy_email: text(320),
    })
    .optional(),
});

interface EventMapping {
  readonly status: string;
  readonly mediaStatus: string;
}

const EVENTS: Readonly<Record<string, EventMapping>> = {
  MEDIA_PENDING: { status: 'pending', mediaStatus: 'pending' },
  MEDIA_APPROVED: { status: 'approved', mediaStatus: 'processing' },
  MEDIA_AUTO_APPROVED: { status: 'approved', mediaStatus: 'processing' },
  MEDIA_AVAILABLE: { status: 'approved', mediaStatus: 'available' },
  MEDIA_DECLINED: { status: 'declined', mediaStatus: 'unknown' },
  MEDIA_FAILED: { status: 'failed', mediaStatus: 'unknown' },
};

function clean(value: string | undefined, max: number): string | undefined {
  // eslint-disable-next-line no-control-regex
  const trimmed = value?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  return trimmed ? trimmed : undefined;
}

/**
 * Seerr's webhook agent. The owner is described by username/email only: there is no Plex id in
 * the payload, so the watcher's username fallback (which needs one) never applies and a push can
 * only reach a user whose Seerr identity was already linked.
 */
export const seerrWebhookAdapter: WebhookAdapter = {
  integration: 'seerr',
  sourceId: 'seerr',
  parse(body) {
    const payload = SeerrPayloadSchema.parse(body);
    const mapping = EVENTS[payload.notification_type];
    if (!mapping) return { ignored: 'unsupported_event' };
    const request = payload.request;
    if (!request) return { ignored: 'no_request' };
    const username = clean(request.requestedBy_username, 200);
    const email = clean(request.requestedBy_email, 320);
    if (!username && !email) return { ignored: 'no_owner' };
    const partial = (payload.media?.status ?? '').toUpperCase().includes('PARTIAL');
    const status = requestStatusRegistry.map('seerr', {
      status: mapping.status,
      mediaStatus:
        mapping.mediaStatus === 'available' && partial ? 'partially_available' : mapping.mediaStatus,
    });
    const item: WatchedRequest = {
      externalId: request.request_id,
      owner: {
        integration: 'seerr',
        ...(username ? { username } : {}),
        ...(email ? { email } : {}),
      },
      title: clean(payload.subject, 200) ?? null,
      status,
      link: '#/requests',
      updatedAt: new Date().toISOString(),
    };
    return [item];
  },
};
