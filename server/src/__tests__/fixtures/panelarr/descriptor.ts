import { z } from 'zod';
import type { RecentRequestItem } from '@homelobby/shared';
import {
  parseUrlEnv,
  type IntegrationDescriptor,
} from '../../../integrations/index.js';
import type { AccountDataProvider } from '../../../services/accountData/index.js';
import type { AvailabilityChecker } from '../../../services/availability/index.js';
import { IssueProviderError, type IssueProvider } from '../../../services/issues/index.js';
import type { NotificationSourceDefinition } from '../../../services/notifications/index.js';
import type { OnboardingTemplate } from '../../../services/onboarding/index.js';
import { ledgerCounter, type LocalQuotaDefinition } from '../../../services/quotas/index.js';
import type { RequestSource, SourceRecentRequestItem } from '../../../services/requests/index.js';
import type { UserStatProvider } from '../../../services/stats/index.js';
import {
  createPanelarrClient,
  PANELARR_FEATURE,
  type PanelarrClient,
  type PanelarrRequestRow,
} from './client.js';
import {
  PANELARR_QUOTA_INTEGRATION,
  PANELARR_QUOTA_KIND,
  registerPanelarrRoutes,
} from './routes.js';

const FEATURE_IDS = [PANELARR_FEATURE] as const;

/** What the Account page reads under `integrations.panelarr`; any other upstream field is dropped. */
export const PanelarrAccountDataSchema = z.object({
  unread: z.number().int().nonnegative(),
  region: z.string().nullable(),
});

const STATUS: Record<PanelarrRequestRow['status'], RecentRequestItem['status']> = {
  queued: 'pending',
  downloading: 'downloading',
  done: 'available',
};

function requestSource(client: PanelarrClient): RequestSource {
  return {
    id: 'comics',
    label: 'Comics',
    domain: 'comics',
    mediaTypes: ['comic'],
    nativeInbox: false,
    featureIds: FEATURE_IDS,
    isConfigured: () => client.isConfigured,
    async listRecent({ viewer, allUsers }): Promise<SourceRecentRequestItem[]> {
      const rows = await client.listRequests();
      return rows
        .filter((row) => allUsers || row.requestedBy === viewer.username)
        .map((row) => ({
          id: `comics-${row.id}`,
          domain: 'comics',
          mediaType: 'comic',
          externalId: row.id,
          title: row.title,
          subtitle: null,
          imageUrl: null,
          status: STATUS[row.status],
          requestedBy: row.requestedBy,
          createdAt: row.createdAt,
          group: null,
          book: null,
        }));
    },
  };
}

function issueProvider(client: PanelarrClient): IssueProvider {
  return {
    id: 'comics',
    label: 'Comics',
    domain: 'comics',
    featureIds: FEATURE_IDS,
    capabilities: { create: true, threads: false, comment: false, setStatus: false, unread: false },
    issueTypes: [
      { id: 'missing_pages', label: 'Missing pages' },
      { id: 'wrong_series', label: 'Wrong series' },
    ],
    maxMessageLength: 500,
    isConfigured: () => client.isConfigured,
    isValidId: (id) => /^\d+$/.test(id),
    async list(viewer, { allUsers }) {
      const rows = await client.listIssues(viewer);
      return rows
        .filter((row) => allUsers || row.reportedBy === viewer.username)
        .map((row) => ({
          provider: 'comics',
          id: row.id,
          title: row.seriesTitle,
          issueType: row.kind,
          status: row.open ? ('open' as const) : ('resolved' as const),
          message: row.message,
          reportedBy: row.reportedBy,
          createdAt: row.createdAt,
          updatedAt: null,
          commentCount: null,
          unread: null,
          target: { kind: 'comic', id: row.seriesId },
        }));
    },
    async create(viewer, input) {
      if (input.target.kind !== 'comic') throw new IssueProviderError(400, 'Invalid issue payload');
      const title = input.target.title ?? input.target.id;
      const created = await client.createIssue(viewer, {
        seriesId: input.target.id,
        seriesTitle: title,
        kind: input.issueType,
        message: input.message,
      });
      return {
        provider: 'comics',
        id: created.id,
        title,
        issueType: input.issueType,
        status: 'open' as const,
        message: input.message,
        reportedBy: viewer.username,
        createdAt: new Date().toISOString(),
        updatedAt: null,
        commentCount: null,
        unread: null,
        target: { kind: 'comic', id: input.target.id },
      };
    },
  };
}

const quotaDefinition: LocalQuotaDefinition = {
  integration: PANELARR_QUOTA_INTEGRATION,
  integrationLabel: 'Comics',
  integrationIcon: 'book',
  kind: PANELARR_QUOTA_KIND,
  kindLabel: 'Comic requests',
  countUsed: ledgerCounter(PANELARR_QUOTA_INTEGRATION, PANELARR_QUOTA_KIND),
  featureIds: [PANELARR_FEATURE],
};

const notificationSource: NotificationSourceDefinition = {
  source: 'comics',
  label: 'Comics',
  emailByDefault: false,
  featureIds: FEATURE_IDS,
};

function statProvider(client: PanelarrClient): UserStatProvider {
  return {
    id: 'comics',
    serviceSlug: 'panelarr',
    featureIds: FEATURE_IDS,
    isConfigured: () => client.isConfigured,
    async getStats(user) {
      const stats = await client.stats(user);
      return [
        { id: 'unread', label: 'Unread issues', value: String(stats.unread), serviceSlug: 'panelarr' },
        { id: 'owned', label: 'Comics owned', value: String(stats.owned), serviceSlug: 'panelarr' },
      ];
    },
  };
}

function onboardingTemplate(client: PanelarrClient): OnboardingTemplate {
  return {
    id: 'panelarr.start',
    serviceSlug: 'panelarr',
    featureIds: FEATURE_IDS,
    placements: ['discover'],
    defaultTitle: 'Start your pull list',
    defaultBody: 'Search the comics library and request the series you follow.',
    actionLabel: 'Open comics',
    action: { type: 'route', route: '#/comics' },
    enabledByDefault: true,
    isApplicable: () => client.isConfigured,
  };
}

function accountData(client: PanelarrClient): AccountDataProvider {
  return {
    id: 'panelarr',
    featureIds: FEATURE_IDS,
    schema: PanelarrAccountDataSchema,
    isConfigured: () => client.isConfigured,
    // The upstream also sends fields the page must not see; the schema strips them.
    async load({ user }) {
      return { ...(await client.account(user)), region: client.region === '' ? null : client.region };
    },
  };
}

function availabilityChecker(client: PanelarrClient): AvailabilityChecker {
  return {
    id: 'panelarr',
    kinds: ['comic'],
    isConfigured: () => client.isConfigured,
    async search(query) {
      return (await client.search(query)).map((r) => ({ title: r.title, authors: [] }));
    },
  };
}

export interface PanelarrDescriptorOptions {
  /** The only way Panelarr reaches the network; tests pass a fake. */
  readonly fetchImpl: typeof fetch;
}

/** The whole server side of the invented Panelarr service: one descriptor, no core edit. */
export function createPanelarrDescriptor(
  options: PanelarrDescriptorOptions,
): IntegrationDescriptor<PanelarrClient> {
  return {
    slug: 'panelarr',
    name: 'Panelarr',
    description: 'Comics library and requests',
    categories: ['media'],
    icon: 'book',
    envKeys: ['PANELARR_URL', 'PANELARR_API_KEY'],
    optionalEnvKeys: ['PANELARR_REGION'],
    capabilities: [],
    blueprint: {
      healthProbePath: '/api/health',
      visibility: 'all_users',
      sortOrder: 60,
      actionLabel: 'Read',
      getUrl: (_config, env) => parseUrlEnv(env, 'PANELARR_URL'),
    },
    features: [
      {
        id: PANELARR_FEATURE,
        label: 'Comics',
        description: 'Search, request and track comics.',
        routePrefixes: ['/api/requests/comics'],
        isConfigured: ({ client }) => client?.isConfigured === true,
      },
    ],
    register: {
      requestSources: (registry, { client }) => {
        if (client) registry.register(requestSource(client));
      },
      issueProviders: (registry, { client }) => {
        if (client) registry.register(issueProvider(client));
      },
      // Limits are counted for the whole app, so an unconfigured service adds no quota group.
      quotas: (registry, { client }) => {
        if (client?.isConfigured) registry.register(quotaDefinition);
      },
      notificationSources: (registry) => registry.register(notificationSource),
      userStats: (registry, { client }) => {
        if (client) registry.register(statProvider(client));
      },
      onboarding: (registry, { client }) => {
        if (client) registry.register(onboardingTemplate(client));
      },
      accountData: (registry, { client }) => {
        if (client) registry.register(accountData(client));
      },
      availabilityCheckers: (registry, { client }) => {
        if (client) registry.register(availabilityChecker(client));
      },
    },
    registerRoutes: registerPanelarrRoutes,
    create({ env }) {
      return {
        provider: createPanelarrClient({
          baseUrl: parseUrlEnv(env, 'PANELARR_URL'),
          apiKey: env.get('PANELARR_API_KEY'),
          region: env.get('PANELARR_REGION'),
          fetchImpl: options.fetchImpl,
        }),
      };
    },
  };
}
