import type { AuthUser, IssueListResponse, IssueProviderInfo, IssueSummary } from '@homelobby/shared';
import type { IssueLogger, IssueProvider, IssueProviderRegistry } from './types.js';

export function toProviderInfo(provider: IssueProvider): IssueProviderInfo {
  return {
    id: provider.id,
    label: provider.label,
    domain: provider.domain,
    capabilities: { ...provider.capabilities },
    issueTypes: provider.issueTypes.map((t) => ({ id: t.id, label: t.label })),
    maxMessageLength: provider.maxMessageLength,
    detailFields: (provider.detailFields ?? []).map((f) => ({ ...f })),
  };
}

function timeOf(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Merged issue list across every configured provider, newest first. A provider that throws is logged
 * and skipped so one broken upstream never hides the others.
 */
export async function listIssues(
  registry: IssueProviderRegistry,
  ctx: { readonly viewer: AuthUser; readonly allUsers: boolean; readonly log: IssueLogger },
): Promise<IssueListResponse> {
  const active = registry.list().filter((p) => p.isConfigured());
  const settled = await Promise.allSettled(
    active.map((p) => p.list(ctx.viewer, { allUsers: ctx.allUsers })),
  );
  const items: IssueSummary[] = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      items.push(...result.value);
      return;
    }
    ctx.log.warn(
      {
        provider: active[index]?.id,
        err: result.reason instanceof Error ? result.reason.message : 'Unknown error',
      },
      'Issue provider list failed; skipping',
    );
  });
  items.sort((a, b) => timeOf(b.createdAt) - timeOf(a.createdAt));
  return { items, providers: active.map(toProviderInfo) };
}
