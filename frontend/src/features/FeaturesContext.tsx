import { createContext, useContext, type ReactNode } from 'react';

/**
 * The features the server reports as available, for components too deep to be handed the set.
 * `null` (no provider) means "unknown": presentation shows everything and the server still
 * refuses a switched-off feature.
 */
const AvailableFeaturesContext = createContext<ReadonlySet<string> | null>(null);

export function FeaturesProvider({
  available,
  children,
}: {
  readonly available: ReadonlySet<string>;
  readonly children: ReactNode;
}): JSX.Element {
  return <AvailableFeaturesContext.Provider value={available}>{children}</AvailableFeaturesContext.Provider>;
}

/** True when `id` is available, or when no provider is mounted. */
export function useFeatureAvailable(id: string): boolean {
  const available = useContext(AvailableFeaturesContext);
  return available === null || available.has(id);
}
