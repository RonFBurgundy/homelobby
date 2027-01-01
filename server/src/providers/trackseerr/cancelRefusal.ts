import { RequestCancelRefusal } from '../../services/requests/types.js';
import {
  TrackseerrForbiddenError,
  TrackseerrHttpError,
  TrackseerrUnlinkedError,
} from './errors.js';

/**
 * Maps a `deleteRequest` failure to a refusal with a user-safe message; shared by the music DELETE
 * route and the request source. Null for failures that should be logged and answered with a 502.
 */
export function toTrackseerrCancelRefusal(err: unknown): RequestCancelRefusal | null {
  if (err instanceof RequestCancelRefusal) return err;
  if (err instanceof TrackseerrForbiddenError) {
    return new RequestCancelRefusal(403, 'forbidden', 'Not allowed to remove this request');
  }
  if (err instanceof TrackseerrUnlinkedError) {
    return new RequestCancelRefusal(409, 'unlinked', err.message);
  }
  if (err instanceof Error && err.message === 'Invalid request ID') {
    return new RequestCancelRefusal(404, 'not_found', 'Request not found');
  }
  if (err instanceof TrackseerrHttpError) {
    if (err.status === 404) {
      return new RequestCancelRefusal(404, 'not_found', 'Request not found');
    }
    // TrackSeerr answers 400 when its own rules refuse the delete (only pending for non-admins).
    if (err.status === 400) {
      return new RequestCancelRefusal(400, 'refused', 'TrackSeerr does not allow cancelling this request');
    }
  }
  return null;
}
