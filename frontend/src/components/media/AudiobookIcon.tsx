import { forwardRef } from 'react';
import type { LucideProps } from 'lucide-react';

/**
 * Two tall book spines with short TMA-1-style ear cups on their upper third and an over-the-top headband.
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
      {/* floating over-the-top headband */}
      <path d="M3.75 7.5C3.75 3.5 7.75 2 12 2C16.25 2 20.25 3.5 20.25 7.5" />
      {/* taller rectangular TMA-1 ear cups */}
      <rect x="2" y="7" width="3.5" height="5" rx="1" />
      <rect x="18.5" y="7" width="3.5" height="5" rx="1" />
      {/* two wider tall book spines */}
      <rect x="6.5" y="5.5" width="5" height="17" rx="1" />
      <rect x="12.5" y="5.5" width="5" height="17" rx="1" />
    </svg>
  );
});
