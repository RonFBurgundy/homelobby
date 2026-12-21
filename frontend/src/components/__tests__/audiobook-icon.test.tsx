import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LucideIcon } from 'lucide-react';
import { AudiobookIcon } from '../media';

describe('AudiobookIcon', () => {
  it('renders an SVG with 24x24 viewBox, currentColor stroke, headphone path, and both book-spine paths', () => {
    const html = renderToStaticMarkup(<AudiobookIcon />);

    expect(html).toContain('<svg');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('width="24"');
    expect(html).toContain('height="24"');
    expect(html).toContain('stroke-width="2"');
    expect(html).toContain('aria-hidden="true"');

    // Headphone band and ear cups path
    expect(html).toContain(
      'd="M3 14h2a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 5 21h-.5A1.5 1.5 0 0 1 3 19.5V12a9 9 0 0 1 18 0v7.5A1.5 1.5 0 0 1 19.5 21H19a1.5 1.5 0 0 1-1.5-1.5v-4A1.5 1.5 0 0 1 19 14h2"',
    );
    // Two vertical book-spine paths centered between the ear cups
    expect(html).toContain('d="M12 8v11"');
    expect(html).toContain('d="M9 8h6v11H9z"');
  });

  it('honours size, className, color, and absoluteStrokeWidth props', () => {
    const html = renderToStaticMarkup(
      <AudiobookIcon
        size={16}
        className="h-4 w-4 text-amber"
        color="#e5a00d"
        strokeWidth={2}
        absoluteStrokeWidth
      />,
    );

    expect(html).toContain('width="16"');
    expect(html).toContain('height="16"');
    expect(html).toContain('class="h-4 w-4 text-amber"');
    expect(html).toContain('stroke="#e5a00d"');
    expect(html).toContain('stroke-width="3"');
  });

  it('is assignable to LucideIcon for PageDef and icon maps', () => {
    const Icon: LucideIcon = AudiobookIcon;
    const html = renderToStaticMarkup(<Icon size={20} className="h-5 w-5" />);
    expect(html).toContain('width="20"');
    expect(html).toContain('class="h-5 w-5"');
  });
});
