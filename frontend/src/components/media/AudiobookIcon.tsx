import { forwardRef } from 'react';
import type { LucideProps } from 'lucide-react';

/**
 * Two upright book spines standing between TMA-1-style rectangular headphone ear cups under an over-the-top headband.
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
      {/* over-the-top headband */}
      <path d="M4.5 13C4.5 7.7 7.7 4.5 12 4.5S19.5 7.7 19.5 13" />
      {/* TMA-1 style rectangular ear cups */}
      <rect x="2.5" y="12.5" width="3.5" height="8" rx="1.5" />
      <rect x="18" y="12.5" width="3.5" height="8" rx="1.5" />
      {/* two upright book spines */}
      <rect x="7.5" y="11" width="3.5" height="9.5" rx="1" />
      <rect x="13" y="11" width="3.5" height="9.5" rx="1" />
    </svg>
  );
});
