import type { ReactNode } from 'react';
import { STATUS_TONE_CLASSES, type StatusTone } from './statusTones';

export interface StatusChipProps {
  readonly tone: StatusTone;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly className?: string;
  readonly title?: string;
  readonly ariaLabel?: string;
}

export function StatusChip({ tone, label, icon, className, title, ariaLabel }: StatusChipProps) {
  return (
    <span
      title={title}
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 font-mono text-micro font-semibold uppercase tracking-wider whitespace-nowrap ${STATUS_TONE_CLASSES[tone]}${className ? ` ${className}` : ''}`}
    >
      {icon ? (
        <span className="inline-flex h-3 w-3 shrink-0 items-center justify-center [&>svg]:h-3 [&>svg]:w-3" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {label}
    </span>
  );
}
