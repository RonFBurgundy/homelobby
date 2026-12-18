import { useCallback, useEffect, useState } from 'react';
import type { OnboardingCard } from '@homelobby/shared';
import { dismissOnboardingCard, fetchOnboardingCards } from '../services/onboardingApi';

export function removeCard(cards: readonly OnboardingCard[], id: string): OnboardingCard[] {
  return cards.filter((card) => card.id !== id);
}

export interface OnboardingCardsState {
  readonly cards: OnboardingCard[];
  readonly error: string | null;
  readonly dismiss: (id: string) => void;
}

export function useOnboardingCards(
  placement: string | null,
  csrfToken: string | null,
  refreshKey = 0,
): OnboardingCardsState {
  const [cards, setCards] = useState<OnboardingCard[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (placement === null) {
      setCards([]);
      return undefined;
    }
    let cancelled = false;
    fetchOnboardingCards(placement)
      .then((next) => {
        if (!cancelled) setCards(next);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn('[onboarding] Failed to load cards:', err);
        setCards([]);
      });
    return () => {
      cancelled = true;
    };
  }, [placement, refreshKey]);

  const dismiss = useCallback(
    (id: string): void => {
      if (!csrfToken) return;
      const snapshot = cards;
      setError(null);
      setCards(removeCard(snapshot, id));
      dismissOnboardingCard(id, csrfToken).catch((err: unknown) => {
        setCards(snapshot);
        setError(err instanceof Error ? err.message : 'Unable to dismiss this card.');
      });
    },
    [cards, csrfToken],
  );

  return { cards, error, dismiss };
}
