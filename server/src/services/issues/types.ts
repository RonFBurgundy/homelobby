import type {
  AuthUser,
  CreateIssueRequest,
  IssueComment,
  IssueDetailField,
  IssueProviderCapabilities,
  IssueSummary,
  IssueTarget,
  IssueThreadResponse,
} from '@homelobby/shared';
import type { FeatureScoped } from '../features/visibility.js';

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface IssueLogger {
  warn(obj: object, msg: string): void;
}

export interface IssueListContext {
  readonly viewer: AuthUser;
  /** True when the viewer is an admin. Providers only widen what they list when their upstream already does. */
  readonly allUsers: boolean;
}

export interface IssueTypeOption {
  readonly id: string;
  readonly label: string;
}

/**
 * One issue tracker (an upstream or Home Lobby's own table). Adding an integration means writing one of
 * these and registering it in `createDefaultIssueProviderRegistry`; the routes and merged list never change.
 *
 * Ownership is the provider's job: every method acts as `viewer` and must refuse (as "not found") any
 * issue the viewer may not see.
 */
export interface IssueProvider extends FeatureScoped {
  /** Slug, unique across the registry. */
  readonly id: string;
  readonly label: string;
  /** Domain slug (e.g. 'media', 'music', 'books'). Several providers may share one. */
  readonly domain: string;
  /** Optional per-target-kind domain mapping for multi-kind providers. */
  readonly kindDomains?: Readonly<Record<string, string>>;
  readonly capabilities: IssueProviderCapabilities;
  readonly issueTypes: readonly IssueTypeOption[];
  /** Extra create inputs this provider accepts; keys outside this list are rejected with 400. */
  /** Longest create message the provider's upstream/schema accepts; the route enforces it before create. */
  readonly maxMessageLength: number;
  readonly detailFields?: readonly IssueDetailField[];
  isConfigured(): boolean;
  /** Narrows `featureIds` per issue (e.g. a local provider holding two kinds); absent keeps every issue. */
  itemFeatureIds?(issue: IssueSummary): readonly string[];
  /** Narrows `featureIds` for a create target; absent means the provider-level features rule it. */
  targetFeatureIds?(target: IssueTarget): readonly string[];
  /** True when `id` has the shape this provider issues; checked before any upstream call. */
  isValidId(id: string): boolean;
  list(viewer: AuthUser, ctx: { readonly allUsers: boolean }): Promise<IssueSummary[]>;
  create?(viewer: AuthUser, input: CreateIssueRequest): Promise<IssueSummary>;
  thread?(viewer: AuthUser, id: string): Promise<IssueThreadResponse>;
  comment?(viewer: AuthUser, id: string, body: string): Promise<IssueComment>;
  setStatus?(viewer: AuthUser, id: string, status: 'open' | 'resolved'): Promise<IssueThreadResponse>;
}

/** A provider that implements the whole thread surface (Seerr, TrackSeerr). */
export type ThreadedIssueProvider = IssueProvider &
  Required<Pick<IssueProvider, 'create' | 'thread' | 'comment' | 'setStatus'>>;

export interface IssueProviderRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(provider: IssueProvider): void;
  list(): readonly IssueProvider[];
  get(id: string): IssueProvider | undefined;
  forDomain(domain: string): readonly IssueProvider[];
}

/** Raised by providers for client-attributable failures; routes send `code` and `message` as-is. */
export class IssueProviderError extends Error {
  constructor(
    readonly code: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
    this.name = 'IssueProviderError';
  }
}

/** Rejects any detail key the provider did not declare. */
export function assertKnownDetails(
  provider: Pick<IssueProvider, 'detailFields'>,
  details: CreateIssueRequest['details'],
): void {
  const allowed = new Set((provider.detailFields ?? []).map((f) => f.key));
  for (const key of Object.keys(details ?? {})) {
    if (!allowed.has(key)) {
      throw new IssueProviderError(400, 'Invalid issue payload');
    }
  }
}
