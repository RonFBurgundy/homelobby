import { ArrowLeft } from 'lucide-react';
import { ToolButton, ViewToolbar } from '../ui';
import { goBackOrHome } from '../../navigation';

export interface CollectionUnavailableViewProps {
  readonly message?: string;
}

/** Shown for a browse route whose source is not registered; keeps the back key. */
export function CollectionUnavailableView({
  message = 'This collection is not available.',
}: CollectionUnavailableViewProps): JSX.Element {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewToolbar
        left={<ToolButton icon={<ArrowLeft />} label="Back to Discover" onClick={goBackOrHome} />}
      />
      <div
        role="alert"
        className="mt-4 rounded-[4px] border border-status-error/40 bg-[var(--bg-surface)] p-6 text-center text-xs text-status-error"
      >
        {message}
      </div>
    </div>
  );
}
