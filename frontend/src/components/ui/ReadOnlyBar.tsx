import { Lock } from 'lucide-react';
import { STATUS_TONE_CLASSES } from './statusTones';

export interface ReadOnlyBarProps {
  readonly readOnly: boolean;
}

/** Slim, non-dismissible strip shown on a read-only development copy. */
export function ReadOnlyBar({ readOnly }: ReadOnlyBarProps): JSX.Element | null {
  if (!readOnly) return null;
  return (
    <div
      role="status"
      data-testid="read-only-bar"
      className={`flex shrink-0 items-center justify-center gap-2 border-b px-3 py-1 text-xs font-semibold ${STATUS_TONE_CLASSES.attention}`}
    >
      <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>Read-only copy — changes are disabled</span>
    </div>
  );
}
