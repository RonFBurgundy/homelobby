import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReadOnlyBar } from '../ReadOnlyBar';

describe('ReadOnlyBar', () => {
  it('renders the notice when the server reports a read-only copy', () => {
    const html = renderToStaticMarkup(<ReadOnlyBar readOnly />);
    expect(html).toContain('Read-only copy');
    expect(html).toContain('role="status"');
  });

  it('renders nothing otherwise', () => {
    expect(renderToStaticMarkup(<ReadOnlyBar readOnly={false} />)).toBe('');
  });
});
