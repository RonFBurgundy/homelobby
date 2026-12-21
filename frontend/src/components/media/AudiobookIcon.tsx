import { forwardRef } from 'react';
import type { LucideProps } from 'lucide-react';

/**
 * Custom lucide-compatible Audiobook icon: a vertical standing book centered
 * between headphone ear cups under the band.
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
      {/* headphones: band + two ear cups */}
      <path d="M3 13h2.5a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5a9 9 0 0 1 18 0v5a2 2 0 0 1-2 2h-.5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2H21" />
      {/* single tall book (the "head") poking above the band */}
      <rect x="8.75" y="2" width="6.5" height="19" rx="1" />
    </svg>
  );
});
