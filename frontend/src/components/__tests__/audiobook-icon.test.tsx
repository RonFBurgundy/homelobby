import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LucideIcon } from 'lucide-react';
import { AudiobookIcon } from '../media';

describe('AudiobookIcon', () => {
  it('renders an SVG with 24x24 viewBox, currentColor stroke, over-the-top headband, and two book rects', () => {
    const html = renderToStaticMarkup(<AudiobookIcon />);

    expect(html).toContain('<svg');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('width="24"');
    expect(html).toContain('height="24"');
    expect(html).toContain('stroke-width="2"');
    expect(html).toContain('aria-hidden="true"');

    // Over-the-top headband path
    expect(html).toContain('d="M3.75 7.5C3.75 3.5 7.75 2 12 2C16.25 2 20.25 3.5 20.25 7.5"');
    expect(html).toContain('<rect');
    expect(html).toContain('x="6.5"');
    expect(html).toContain('x="12.5"');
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
