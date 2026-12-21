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
      {/* Headphone band and two ear cups */}
      <path d="M3 14h2a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 5 21h-.5A1.5 1.5 0 0 1 3 19.5V12a9 9 0 0 1 18 0v7.5A1.5 1.5 0 0 1 19.5 21H19a1.5 1.5 0 0 1-1.5-1.5v-4A1.5 1.5 0 0 1 19 14h2" />
      {/* Vertical book spine centered between the cans */}
      <path d="M12 8v11" />
      <path d="M9 8h6v11H9z" />
    </svg>
  );
});
