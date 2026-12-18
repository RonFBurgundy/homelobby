import type { AccountSummaryResponse } from '@homelobby/shared';

/** Payloads panels saved, keyed by integration slug. */
export type SavedIntegrationData = Readonly<Record<string, unknown>>;

/**
 * The summary with one integration's payload replaced. Everything else, including every other
 * integration's payload, is the same object. No summary (not loaded yet) stays none.
 */
export function withIntegrationData(
  summary: AccountSummaryResponse | null,
  integration: string,
  next: unknown,
): AccountSummaryResponse | null {
  if (!summary) return summary;
  return { ...summary, integrations: { ...summary.integrations, [integration]: next } };
}

/**
 * A freshly loaded summary with the payloads saved since that load started laid over it. The load
 * may have read the server before a save landed; the saved value is the server's confirmed one.
 */
export function reapplySaved(
  loaded: AccountSummaryResponse,
  saved: SavedIntegrationData,
): AccountSummaryResponse {
  return Object.entries(saved).reduce<AccountSummaryResponse>(
    (summary, [integration, next]) => withIntegrationData(summary, integration, next) ?? summary,
    loaded,
  );
}
