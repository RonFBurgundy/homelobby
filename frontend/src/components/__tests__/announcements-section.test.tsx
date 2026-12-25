import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EMPTY_ANNOUNCEMENT_DRAFT } from '../../settings/announcementForm';
import { AnnouncementEditor, AnnouncementsSection } from '../../settings/AnnouncementsSection';

describe('AnnouncementsSection calm UI', () => {
  it('renders a skeleton on initial load with no top alert banner', () => {
    const html = renderToStaticMarkup(<AnnouncementsSection csrfToken="csrf-1" />);
    expect(html).toContain('aria-label="Loading announcements"');
    expect(html).toContain('animate-pulse');
    expect(html).not.toContain('Loading announcements…');
    expect(html).not.toContain('role="alert"');
  });

  it('styles the dismissible checkbox with accent-amber and omits the top border line on the form', () => {
    const html = renderToStaticMarkup(
      <AnnouncementEditor
        idPrefix="ann-test"
        initial={EMPTY_ANNOUNCEMENT_DRAFT}
        saving={false}
        onSave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(html).toContain('accent-amber');
    expect(html).toContain('id="ann-test-dismissible"');
    expect(html).toContain('name="dismissible"');
    expect(html).not.toMatch(/<form[^>]*border-t/);
    expect(html).toContain('tape-deck-btn inline-flex h-9');
    expect(html).toContain('text-amber');
    expect(html).toContain('min-h-[1.25rem]');
    expect(html).not.toContain('role="alert"');
  });
});
