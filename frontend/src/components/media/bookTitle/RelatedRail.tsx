import type { ComponentType, ReactNode } from 'react';

export interface RelatedRailProps {
  readonly label: string;
  readonly icon: ComponentType<{ className?: string }>;
  readonly heading: ReactNode;
  readonly children: ReactNode;
}

/** A titled horizontal rail of related titles under a book window. */
export function RelatedRail({ label, icon: Icon, heading, children }: RelatedRailProps): JSX.Element {
  return (
    <section aria-label={label} className="mt-5 border-t border-line-subtle pt-4">
      <div className="mb-3 flex items-center gap-1.5">
        <Icon className="h-3.5 w-3.5 shrink-0 text-amber" aria-hidden="true" />
        <h4 className="truncate text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          {heading}
        </h4>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2">{children}</div>
    </section>
  );
}
