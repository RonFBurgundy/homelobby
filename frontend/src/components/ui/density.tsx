import { createContext, useContext, type ReactNode } from 'react';
import type { UiDensity } from '@homelobby/shared';

const DensityContext = createContext<UiDensity>('comfortable');

export interface DensityProviderProps {
  readonly density: UiDensity;
  readonly children: ReactNode;
}

export function DensityProvider({ density, children }: DensityProviderProps): JSX.Element {
  return <DensityContext.Provider value={density}>{children}</DensityContext.Provider>;
}

export function useDensity(): UiDensity {
  return useContext(DensityContext);
}

export type CardGridKind = 'poster' | 'tile';

const CARD_GRID_CLASSES: Record<UiDensity, Record<CardGridKind, string>> = {
  comfortable: {
    poster: 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6',
    tile: 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4',
  },
  compact: {
    poster: 'grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7 2xl:grid-cols-8',
    tile: 'grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5',
  },
};

export function cardGridClass(density: UiDensity, kind: CardGridKind): string {
  return CARD_GRID_CLASSES[density][kind];
}
