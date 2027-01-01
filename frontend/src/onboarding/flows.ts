import type { OnboardingAction, OnboardingCard } from '@homelobby/shared';
import { navigate, parseRoute } from '../navigation';

export type OnboardingFlowHandler = () => void;

const flows = new Map<string, OnboardingFlowHandler>();
const listeners = new Set<() => void>();
let version = 0;

function notify(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

/** Views provide handlers for `flow` actions. Returns an unregister function. */
export function registerOnboardingFlow(id: string, handler: OnboardingFlowHandler): () => void {
  flows.set(id, handler);
  notify();
  return () => {
    if (flows.get(id) === handler) {
      flows.delete(id);
      notify();
    }
  };
}

export function getOnboardingFlow(id: string): OnboardingFlowHandler | undefined {
  return flows.get(id);
}

export function subscribeOnboardingFlows(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getOnboardingFlowsVersion(): number {
  return version;
}

let pendingGuide: string | null = null;

/** The Guides view reads this once on mount to preselect a guide. */
export function consumePendingOnboardingGuide(): string | null {
  const value = pendingGuide;
  pendingGuide = null;
  return value;
}

/** Opens the Guides page on a guide; used by card actions and `#/guides?guide=<id>` links. */
export function openOnboardingGuide(guide: string): void {
  pendingGuide = guide;
  navigate({ tab: 'guides', filter: 'all' });
}

const GUIDE_LINK = /^#\/guides\?guide=([a-z0-9-]+)$/;

/** The guide id when `url` is an in-app guide link, otherwise null. */
export function guideFromLink(url: string): string | null {
  return GUIDE_LINK.exec(url)?.[1] ?? null;
}

/** A runnable form of an onboarding action, or null when it cannot run here (unknown flow). */
export function resolveOnboardingAction(
  action: OnboardingAction,
  lookup: (id: string) => OnboardingFlowHandler | undefined = getOnboardingFlow,
): OnboardingFlowHandler | null {
  switch (action.type) {
    case 'flow':
      return lookup(action.flow) ?? null;
    case 'route':
      return () => navigate(parseRoute(action.route));
    case 'guide':
      return () => openOnboardingGuide(action.guide);
    case 'link':
      return () => {
        window.open(action.url, '_blank', 'noopener,noreferrer');
      };
  }
}

/** A runnable action for a card, or null when it cannot run here (unknown flow). */
export function resolveCardAction(
  card: OnboardingCard,
  lookup: (id: string) => OnboardingFlowHandler | undefined = getOnboardingFlow,
): OnboardingFlowHandler | null {
  return resolveOnboardingAction(card.action, lookup);
}

/** Banner placement for a Discover filter; null when no onboarding surface exists for it. */
export function placementForDiscoverFilter(
  filter: string,
  hasOnboarding: (filterId: string) => boolean = (id) => id === 'music' || id === 'books',
): string | null {
  if (filter === 'all') return 'discover';
  return hasOnboarding(filter) ? `discover:${filter}` : null;
}
