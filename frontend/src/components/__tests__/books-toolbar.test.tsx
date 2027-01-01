import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BooksModeTabs } from '../views/BooksView';

describe('BooksModeTabs', () => {
  it('renders New, Popular, All Books, Saved, and My Downloads tabs', () => {
    const html = renderToStaticMarkup(
      <BooksModeTabs
        activeMode="new"
        showingSearch={false}
        hasSelectedCollection={false}
        savedCount={3}
        downloadsCount={2}
        onSelectMode={() => undefined}
      />,
    );
    expect(html).toContain('New');
    expect(html).toContain('Popular');
    expect(html).toContain('All books');
    expect(html).toContain('Saved (3)');
    expect(html).toContain('My downloads (2)');
    expect(html).toContain('aria-pressed="true"');
  });
});
