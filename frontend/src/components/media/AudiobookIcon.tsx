import { forwardRef } from 'react';
import type { LucideProps } from 'lucide-react';

/**
 * Headphones (band landing on ear cups) around two touching upright books with subtle half-weight label bars.
 */
export const AudiobookIcon = forwardRef<SVGSVGElement, LucideProps>(function AudiobookIcon(
  {
    size = 24,
    color = 'currentColor',
    strokeWidth = 2,
    absoluteStrokeWidth,
    className,
    ...rest
  },
  ref,
) {
  const resolvedStrokeWidth = absoluteStrokeWidth
    ? (Number(strokeWidth) * 24) / Number(size)
    : strokeWidth;
  const labelStrokeWidth = Number(resolvedStrokeWidth) / 2;

  return (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={resolvedStrokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...rest}
    >
      {/* headband landing on the ear cups */}
      <path d="M3.5 11.5v-1a8.5 8.5 0 0 1 17 0v1" />
      {/* ear cups */}
      <rect x="1.75" y="11.5" width="3.5" height="8.5" rx="1.75" />
      <rect x="18.75" y="11.5" width="3.5" height="8.5" rx="1.75" />
      {/* two touching upright books, right one shorter */}
      <rect x="6.75" y="5.75" width="5.25" height="16.5" rx="1" />
      <rect x="12" y="8" width="5.25" height="14.25" rx="1" />
      {/* subtle spine label bars at half weight */}
      <path
        d="M8.125 9h2.5M8.125 19.5h2.5M13.375 11h2.5M13.375 19.5h2.5"
        strokeWidth={labelStrokeWidth}
        strokeLinecap="butt"
      />
    </svg>
  );
});
