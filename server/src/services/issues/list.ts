import type { AuthUser, IssueListResponse, IssueProviderInfo, IssueSummary } from '@homelobby/shared';
import { filterVisible, isVisible, type FeatureGate } from '../features/visibility.js';
import type { IssueLogger, IssueProvider, IssueProviderRegistry } from './types.js';

export function toProviderInfo(
  provider: IssueProvider,
  visibility?: { readonly features?: FeatureGate; readonly viewer: AuthUser },
): IssueProviderInfo {
  let kindDomains: Record<string, string> | undefined;
  if (provider.kindDomains) {
    kindDomains = {};
    for (const [kind, domain] of Object.entries(provider.kindDomains)) {
      const featureIds = provider.targetFeatureIds?.({ kind, id: '_' });
      if (!visibility || isVisible(visibility.features, featureIds, visibility.viewer)) {
        kindDomains[kind] = domain;
      }
    }
  }
  return {
    id: provider.id,
    label: provider.label,
    domain: provider.domain,
    ...(kindDomains ? { kindDomains } : {}),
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
  ctx: {
    readonly viewer: AuthUser;
    readonly allUsers: boolean;
    readonly log: IssueLogger;
    /** Hides providers (and, where a provider narrows it, single issues) whose features are off. */
    readonly features?: FeatureGate;
  },
): Promise<IssueListResponse> {
  const active = filterVisible(ctx.features, registry.list(), ctx.viewer).filter((p) => p.isConfigured());
  const settled = await Promise.allSettled(
    active.map((p) => p.list(ctx.viewer, { allUsers: ctx.allUsers })),
  );
  const items: IssueSummary[] = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      const provider = active[index];
      items.push(
        ...result.value.filter(
          (issue) =>
            !provider?.itemFeatureIds ||
            isVisible(ctx.features, provider.itemFeatureIds(issue), ctx.viewer),
        ),
      );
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
  return {
    items,
    providers: active.map((p) => toProviderInfo(p, { features: ctx.features, viewer: ctx.viewer })),
  };
}
