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
      <path d="M4.25 7.5C4.25 3.5 8 2 12 2C16 2 19.75 3.5 19.75 7.5" />
      {/* short TMA-1 style ear cups (upper third of the books) */}
      <rect x="2.5" y="7" width="3.5" height="4" rx="1" />
      <rect x="18" y="7" width="3.5" height="4" rx="1" />
      {/* two tall book spines (~75% height) */}
      <rect x="7.5" y="5.5" width="3.5" height="17" rx="1" />
      <rect x="13" y="5.5" width="3.5" height="17" rx="1" />
    </svg>
  );
});
