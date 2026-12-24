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
      <path d="M4.5 12v-1a7.5 7.5 0 0 1 15 0v1" />
      {/* ear cups */}
      <rect x="3" y="12" width="3" height="6" rx="1.5" />
      <rect x="18" y="12" width="3" height="6" rx="1.5" />
      {/* two touching upright books, right one shorter */}
      <rect x="7.5" y="8" width="4.5" height="13" rx="1" />
      <rect x="12" y="9.5" width="4.5" height="11.5" rx="1" />
      {/* subtle spine label bars at half weight */}
      <path
        d="M8.75 11h2M8.75 18h2M13.25 12.5h2M13.25 18h2"
        strokeWidth={labelStrokeWidth}
        strokeLinecap="butt"
      />
    </svg>
  );
});
