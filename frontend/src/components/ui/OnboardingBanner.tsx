import { useEffect, useRef, useSyncExternalStore } from 'react';
import { BookOpen, Music, Radio, Sparkles, Tv, type LucideIcon } from 'lucide-react';
import type { OnboardingCard } from '@homelobby/shared';
import { navigate, parseRoute } from '../../navigation';
import {
  getOnboardingFlowsVersion,
  guideFromLink,
  openOnboardingGuide,
  renderLimitedMarkdown,
  resolveCardAction,
  subscribeOnboardingFlows,
  useOnboardingCards,
} from '../../onboarding';
import { useToast } from './Toast';

const SERVICE_ICONS: Readonly<Record<string, LucideIcon>> = {
  trackseerr: Music,
  plex: Radio,
  'calibre-web': BookOpen,
  jellyfin: Tv,
  emby: Tv,
  navidrome: Music,
};

export function iconForService(serviceSlug: string): LucideIcon {
  return SERVICE_ICONS[serviceSlug] ?? Sparkles;
}

export interface OnboardingCardViewProps {
  readonly card: OnboardingCard;
  readonly canDismiss: boolean;
  readonly onDismiss: (id: string) => void;
}

export function OnboardingCardView({
  card,
  canDismiss,
  onDismiss,
}: OnboardingCardViewProps): JSX.Element {
  const Icon = iconForService(card.serviceSlug);
  const run = resolveCardAction(card);
  return (
    <section
      aria-label={card.title}
      className="flex w-full flex-col gap-3 rounded-card border border-amber/45 bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-amber" aria-hidden="true" />
        <div>
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-ink">
            {card.title}
          </h2>
          <div className="mt-1 text-xs text-ink-secondary">
            {renderLimitedMarkdown(card.body)}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {card.dismissible && (
          <button
            type="button"
            onClick={() => onDismiss(card.id)}
            disabled={!canDismiss}
            aria-label={`Dismiss: ${card.title}`}
            className="tape-deck-btn h-9 px-3 text-micro text-ink/85 disabled:opacity-50"
          >
            Not now
          </button>
        )}
        {run && (
          <button
            type="button"
            onClick={run}
            className="tape-deck-btn h-9 px-3 text-micro text-amber"
          >
            {card.actionLabel}
          </button>
        )}
        {card.extraLinks?.map((link, index) => (
          <button
            key={`${link.label}-${index}`}
            type="button"
            onClick={() => {
              const guide = guideFromLink(link.url);
              if (guide !== null) {
                openOnboardingGuide(guide);
              } else if (link.url.startsWith('#/')) {
                navigate(parseRoute(link.url));
              } else {
                window.open(link.url, '_blank', 'noopener,noreferrer');
              }
            }}
            className="tape-deck-btn h-9 px-3 text-micro text-ink/85"
          >
            {link.label}
          </button>
        ))}
      </div>
    </section>
  );
}

export interface OnboardingBannerProps {
  /** Null renders nothing (no onboarding surface for this view). */
  readonly placement: string | null;
  readonly csrfToken: string | null;
  /** Bump to refetch, e.g. after a flow completes. */
  readonly refreshKey?: number;
}

export function OnboardingBanner({
  placement,
  csrfToken,
  refreshKey = 0,
}: OnboardingBannerProps): JSX.Element | null {
  const toast = useToast();
  const { cards, error, dismiss } = useOnboardingCards(placement, csrfToken, refreshKey);
  const lastToastedErrorRef = useRef<string | null>(null);

  useEffect(() => {
    if (error && error !== lastToastedErrorRef.current) {
      lastToastedErrorRef.current = error;
      toast.error(error);
    } else if (!error) {
      lastToastedErrorRef.current = null;
    }
  }, [error, toast]);

  // Re-render when views register or unregister flow handlers.
  useSyncExternalStore(subscribeOnboardingFlows, getOnboardingFlowsVersion, getOnboardingFlowsVersion);
  if (cards.length === 0) return null;
  return (
    <div className="space-y-3">
      {cards.map((card) => (
        <OnboardingCardView
          key={card.id}
          card={card}
          canDismiss={csrfToken !== null}
          onDismiss={dismiss}
        />
      ))}
    </div>
  );
}
