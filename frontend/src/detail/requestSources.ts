import type { RecentRequestItem } from '@homelobby/shared';
import type { RequestsFocus } from '../navigation/requestsFocus';
import type { StatusTone } from '../components/ui/statusTones';

/** One member of a request group (e.g. one playlist track) as the generic detail shows it. */
export interface RequestMember {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly tone: StatusTone;
  readonly label: string;
  /** Only requestable members get a request button. */
  readonly requestable: boolean;
  /** Requests this member; present only when `requestable`. */
  readonly request: ((csrfToken: string) => Promise<MemberRequestResult>) | null;
}

export type MemberRequestResult =
  | { readonly status: 'requested' }
  /** The integration already had it; `message` explains and the list should be reloaded. */
  | { readonly status: 'refresh'; readonly message: string };

export interface RequestMemberList {
  readonly members: readonly RequestMember[];
  /** One-line summary shown above the list, e.g. "3 of 10 in library". */
  readonly summary: string | null;
}

/**
 * Adapter that teaches the generic request detail about one integration's grouped requests.
 * Register an adapter per integration; the detail modal has no per-integration branches.
 */
export interface RequestDetailSource {
  /** URL-safe slug, unique across sources. */
  readonly id: string;
  canHandle(item: RecentRequestItem): boolean;
  /** Loads the group's members with their current per-member status. */
  loadMembers(item: RecentRequestItem): Promise<RequestMemberList>;
  /** Where "Open ..." should land in the Requests tab, or null when there is no such page. */
  focusFor?(item: RecentRequestItem): RequestsFocus | null;
  /** Label of the button that follows `focusFor`, e.g. "Open playlist". */
  readonly focusLabel?: string;
}

export function findRequestSource(
  sources: readonly RequestDetailSource[],
  item: RecentRequestItem,
): RequestDetailSource | null {
  return sources.find((source) => source.canHandle(item)) ?? null;
}
