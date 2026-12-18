import { useDensity } from './density';

export type LedState = 'available' | 'partial' | 'processing' | 'pending' | 'failed' | 'off';

export interface StatusLedProps {
  readonly state: LedState;
  readonly label: string;
  readonly className?: string;
}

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
export function StatusLed({ state, label, className = '' }: StatusLedProps): JSX.Element {
  const size = useDensity() === 'compact' ? 'h-2 w-2' : 'h-2.5 w-2.5';
  return (
    <span className={`inline-flex rounded-full bg-obsidian/90 p-1 ${className}`.trim()}>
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
