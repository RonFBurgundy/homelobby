import { useId, useLayoutEffect, useRef, useState } from 'react';

export interface SynopsisProps {
  readonly children: string;
  /** Keep the line breaks of the source text. */
  readonly preserveLines?: boolean;
  /** Clamp to this many lines, with More / Less when the text does not fit. */
  readonly collapsedLines?: number;
  readonly className?: string;
}

/** Literal class names, so Tailwind can see each one. */
const CLAMP_CLASSES = [
  [3, 'line-clamp-3'],
  [4, 'line-clamp-4'],
  [6, 'line-clamp-6'],
  [8, 'line-clamp-8'],
] as const;

/** The class for the supported line count nearest to `lines`. */
function clampClass(lines: number): string {
  return CLAMP_CLASSES.reduce<(typeof CLAMP_CLASSES)[number]>(
    (best, entry) => (Math.abs(entry[0] - lines) < Math.abs(best[0] - lines) ? entry : best),
    CLAMP_CLASSES[0],
  )[1];
}

/** The description of a title or person: the text people open a window to read. */
export function Synopsis({
  children,
  preserveLines = false,
  collapsedLines,
  className,
}: SynopsisProps): JSX.Element {
  const id = useId();
  const ref = useRef<HTMLParagraphElement>(null);
  const [expandedText, setExpandedText] = useState<string | null>(null);
  const [overflows, setOverflows] = useState<boolean>(false);
  // Keyed on the text, so a different title starts collapsed again.
  const expanded = expandedText === children;
  const clamped = collapsedLines !== undefined && !expanded;

  useLayoutEffect(() => {
    // Only a clamped paragraph can be measured; expanded keeps the last answer.
    if (!clamped) return undefined;
    const measure = (): void => {
      const node = ref.current;
      if (node) setOverflows(node.scrollHeight > node.clientHeight);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [children, clamped, collapsedLines]);

  const classes = [
    'text-sm leading-relaxed text-ink',
    preserveLines ? 'whitespace-pre-line' : null,
    clamped ? clampClass(collapsedLines) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' ');

  return (
    <div className={className}>
      <p ref={ref} id={id} className={classes}>
        {children}
      </p>
      {collapsedLines !== undefined && overflows && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpandedText(expanded ? null : children)}
          className="mt-1.5 text-micro font-semibold uppercase tracking-wider text-amber hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
        >
          {expanded ? 'Less' : 'More'}
        </button>
      )}
    </div>
  );
}
