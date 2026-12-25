import { useCallback, useEffect, useState } from 'react';
import type { OnboardingCard } from '@homelobby/shared';
import { dismissOnboardingCard, fetchOnboardingCards } from '../services/onboardingApi';

export function removeCard(cards: readonly OnboardingCard[], id: string): OnboardingCard[] {
  return cards.filter((card) => card.id !== id);
}

/** Module-level cache keyed by placement so OnboardingBanner renders on first paint with zero shift. */
const cardsCache = new Map<string, OnboardingCard[]>();
const inflightFetches = new Map<string, Promise<OnboardingCard[]>>();

const ONBOARDING_STORAGE_PREFIX = 'homelobby:onboarding-cards:';

function onboardingStorageKey(placement: string): string {
  return `${ONBOARDING_STORAGE_PREFIX}${placement}`;
}

function isOnboardingCard(value: unknown): value is OnboardingCard {
  if (typeof value !== 'object' || value === null) return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec['id'] === 'string' &&
    typeof rec['serviceSlug'] === 'string' &&
    typeof rec['placement'] === 'string' &&
    typeof rec['title'] === 'string' &&
    typeof rec['body'] === 'string' &&
    typeof rec['actionLabel'] === 'string' &&
    typeof rec['dismissible'] === 'boolean' &&
    typeof rec['action'] === 'object' &&
    rec['action'] !== null
  );
}

function readStoredOnboardingCards(placement: string): OnboardingCard[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(onboardingStorageKey(placement));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const valid = parsed.filter(isOnboardingCard);
    cardsCache.set(placement, valid);
    return valid;
  } catch (err: unknown) {
    console.warn('[onboarding] Failed to read cached cards:', err);
    return null;
  }
}

function writeStoredOnboardingCards(placement: string, cards: readonly OnboardingCard[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(onboardingStorageKey(placement), JSON.stringify(cards));
  } catch (err: unknown) {
    console.warn('[onboarding] Failed to write cached cards:', err);
  }
}

function clearStoredOnboardingCards(): void {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key !== null && key.startsWith(ONBOARDING_STORAGE_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
    }
  } catch (err: unknown) {
    console.warn('[onboarding] Failed to clear cached cards:', err);
  }
}

export function getCachedOnboardingCards(placement: string | null): OnboardingCard[] | null {
  if (placement === null) return null;
  const inMemory = cardsCache.get(placement);
  if (inMemory !== undefined) return inMemory;
  return readStoredOnboardingCards(placement);
}

/** Primes or refreshes cached onboarding cards for a placement; deduplicates concurrent fetches. */
export function prefetchOnboardingCards(placement: string, force = false): Promise<OnboardingCard[]> {
  if (!force) {
    const cached = getCachedOnboardingCards(placement);
    if (cached !== null) return Promise.resolve(cached);
    const inflight = inflightFetches.get(placement);
    if (inflight !== undefined) return inflight;
  }
  const req = fetchOnboardingCards(placement)
    .then((next) => {
      cardsCache.set(placement, next);
      writeStoredOnboardingCards(placement, next);
      return next;
    })
    .catch((err: unknown) => {
      console.warn('[onboarding] Failed to load cards:', err);
      return cardsCache.get(placement) ?? [];
    })
    .finally(() => {
      if (inflightFetches.get(placement) === req) {
        inflightFetches.delete(placement);
      }
    });
  inflightFetches.set(placement, req);
  return req;
}

/** Clears cached onboarding cards (call on sign-out, user switch, or in tests). */
export function clearOnboardingCardsCache(): void {
  cardsCache.clear();
  inflightFetches.clear();
  clearStoredOnboardingCards();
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
  const [cards, setCards] = useState<OnboardingCard[]>(
    () => getCachedOnboardingCards(placement) ?? [],
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (placement === null) {
      setCards([]);
      return undefined;
    }
    const cached = getCachedOnboardingCards(placement);
    if (cached !== null) {
      setCards(cached);
    } else {
      setCards([]);
    }
    let cancelled = false;
    const shouldForce = refreshKey > 0 || cached !== null;
    void prefetchOnboardingCards(placement, shouldForce).then((next) => {
      if (!cancelled) setCards(next);
    });
    return () => {
      cancelled = true;
    };
  }, [placement, refreshKey]);

  const dismiss = useCallback(
    (id: string): void => {
      if (!csrfToken) return;
      const snapshot = cards;
      const next = removeCard(snapshot, id);
      setError(null);
      setCards(next);
      if (placement !== null) {
        cardsCache.set(placement, next);
        writeStoredOnboardingCards(placement, next);
      }
      dismissOnboardingCard(id, csrfToken).catch((err: unknown) => {
        setCards(snapshot);
        if (placement !== null) {
          cardsCache.set(placement, snapshot);
          writeStoredOnboardingCards(placement, snapshot);
        }
        setError(err instanceof Error ? err.message : 'Unable to dismiss this card.');
      });
    },
    [cards, csrfToken, placement],
  );

  return { cards, error, dismiss };
}
