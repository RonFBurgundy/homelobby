import { createContext, useContext } from 'react';
import { useDensity } from './density';

export type LedState = 'available' | 'partial' | 'processing' | 'pending' | 'failed' | 'off';

export interface StatusLedProps {
  readonly state: LedState;
  readonly label: string;
  readonly className?: string;
  /** Sits over artwork: opaque plate and larger light. Defaults to `ArtStatusContext`. */
  readonly onArt?: boolean;
}

/** True inside an art card's status zone, so every light there stays readable. */
export const ArtStatusContext = createContext<boolean>(false);

const LED_BASE = 'block rounded-full';

function ledClasses(state: LedState): string {
  switch (state) {
    case 'available':
      return 'bg-status-success shadow-led-success';
    case 'partial':
      return 'border border-status-success bg-[linear-gradient(90deg,rgb(var(--c-success))_50%,transparent_50%)] shadow-led-success-dim';
    case 'processing':
      return 'bg-status-info shadow-led-info led-pulse';
    case 'pending':
      return 'bg-amber shadow-led-amber';
    case 'failed':
      return 'bg-status-error shadow-led-error';
    case 'off':
      return 'border border-line bg-transparent';
  }
}

/** Hardware-style status light for art cards. The label is the accessible name and tooltip. */
export function StatusLed({ state, label, className = '', onArt }: StatusLedProps): JSX.Element {
  const compact = useDensity() === 'compact';
  const inArtZone = useContext(ArtStatusContext);
  const overArt = onArt ?? inArtZone;
  const size = overArt
    ? compact ? 'h-2.5 w-2.5' : 'h-3 w-3'
    : compact ? 'h-2 w-2' : 'h-2.5 w-2.5';
  const plate = overArt
    ? 'bg-obsidian p-1.5 shadow-md ring-1 ring-black/70'
    : 'bg-obsidian/90 p-1';
  return (
    <span className={`inline-flex rounded-full ${plate} ${className}`.trim()}>
      <span
        role="img"
        aria-label={label}
        title={label}
        data-led-state={state}
        className={`${LED_BASE} ${size} ${ledClasses(state)}`}
      />
    </span>
  );
}
