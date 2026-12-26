import {
  TitleLinkResolveResponseSchema,
  type ResolvedTitleLink,
  type TitleLinkTarget,
} from '@homelobby/shared';
import { mutationHeaders, requestJson } from './http';

/**
 * Resolves launch links ("Open in Jellyfin") for a batch of titles. The server returns only what this
 * viewer may reach: `url` and `label` are null when the integration, kind or service is not linkable.
 */
export async function resolveTitleLinks(
  targets: readonly TitleLinkTarget[],
  csrfToken: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<readonly ResolvedTitleLink[]> {
  const data = await requestJson(
    '/api/title-links/resolve',
    {
      method: 'POST',
      headers: csrfToken ? mutationHeaders(csrfToken) : { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targets }),
    },
    fetchImpl,
  );
  return TitleLinkResolveResponseSchema.parse(data).links;
}
