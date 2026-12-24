import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LucideIcon } from 'lucide-react';
import { AudiobookIcon } from '../media';

describe('AudiobookIcon', () => {
  it('renders an SVG with 24x24 viewBox, currentColor stroke, headband, ear cups, two books, and half-weight label bars', () => {
    const html = renderToStaticMarkup(<AudiobookIcon />);

    expect(html).toContain('<svg');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('width="24"');
    expect(html).toContain('height="24"');
    expect(html).toContain('stroke-width="2"');
    expect(html).toContain('aria-hidden="true"');

    // Headband path
    expect(html).toContain('d="M3.5 11.5v-1a8.5 8.5 0 0 1 17 0v1"');
    expect(html).toContain('<rect');
    expect(html).toContain('d="M8.125 9h2.5M8.125 19.5h2.5M13.375 11h2.5M13.375 19.5h2.5"');
    expect(html).toContain('x="6.75"');
    expect(html).toContain('x="12"');
    expect(html).toContain('stroke-width="1"');
    expect(html.match(/stroke-width=/g)).toHaveLength(2);
    expect(html).toContain('stroke-linecap="butt"');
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
    expect(html).toContain('stroke-width="1.5"');
  });

  it('is assignable to LucideIcon for PageDef and icon maps', () => {
    const Icon: LucideIcon = AudiobookIcon;
    const html = renderToStaticMarkup(<Icon size={20} className="h-5 w-5" />);
    expect(html).toContain('width="20"');
    expect(html).toContain('class="h-5 w-5"');
  });
});
