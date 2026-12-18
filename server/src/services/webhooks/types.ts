import type { IncomingHttpHeaders } from 'node:http';
import type { WatchedRequest } from '../requests/types.js';

/** Result of parsing one inbound webhook: observations to apply, or a reason it was ignored. */
export type WebhookParseResult = WatchedRequest[] | { readonly ignored: string };

/**
 * One upstream that can push request events. Adapters are pure: they validate and map a
 * payload, nothing else. Authentication, limits and delivery live in the route and watcher.
 */
export interface WebhookAdapter {
  /** Slug used in the URL (`/api/hooks/:integration`) and the secret env name. [a-z0-9_]+ */
  readonly integration: string;
  /** Id of the request source whose snapshots these observations feed. */
  readonly sourceId: string;
  /** Must throw on a malformed payload; the route turns that into a generic 400. */
  parse(body: unknown, headers: IncomingHttpHeaders): WebhookParseResult;
}

export interface WebhookAdapterRegistry {
  /** Throws on an invalid slug or a duplicate integration. */
  register(adapter: WebhookAdapter): void;
  list(): readonly WebhookAdapter[];
  get(integration: string): WebhookAdapter | undefined;
}
