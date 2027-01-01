import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { GuidesConfigResponse } from '@homelobby/shared';
import { parseGuideFromSearch, resolveInitialTab } from '../../App';
import { GuidesView } from '../views';
import { ASK_ADMIN_SENDER_TEXT, buildGuideSteps } from '../views/guides';

const config: GuidesConfigResponse = {
  senderEmail: 'books@example.com',
  ereaderSendingEnabled: true,
  maxAttachmentMb: 50,
  authenticatorRecommended: true,
};

function allText(guide: 'kindle' | 'kobo', cfg: GuidesConfigResponse): string {
  return buildGuideSteps(guide, cfg)
    .map((s) => `${s.title} ${s.text}`)
    .join('\n');
}

describe('buildGuideSteps', () => {
  it('includes the sender address when set', () => {
    expect(allText('kindle', config)).toContain('books@example.com');
    expect(allText('kobo', config)).toContain('books@example.com');
  });

  it('shows the ask-your-admin text when the sender is null', () => {
    const text = allText('kindle', { ...config, senderEmail: null });
    expect(text).toContain(ASK_ADMIN_SENDER_TEXT);
    expect(text).not.toContain('books@example.com');
  });

  it('Kobo steps contain both Stack and USB sections', () => {
    const steps = buildGuideSteps('kobo', config);
    expect(steps.some((s) => s.section === 'stack')).toBe(true);
    expect(steps.some((s) => s.section === 'usb')).toBe(true);
  });

  it('drops the send-from-Home Lobby steps when sending is disabled', () => {
    const off = { ...config, ereaderSendingEnabled: false };
    const kindleIds = buildGuideSteps('kindle', off).map((s) => s.id);
    expect(kindleIds).not.toContain('kindle-send-book');
    expect(kindleIds).toContain('kindle-troubleshooting');
    expect(buildGuideSteps('kindle', config).map((s) => s.id)).toContain('kindle-send-book');
    const koboSteps = buildGuideSteps('kobo', off);
    expect(koboSteps.some((s) => s.section === 'stack')).toBe(false);
    expect(koboSteps.some((s) => s.section === 'usb')).toBe(true);
  });
});

describe('deep links', () => {
  it('parses ?guide= and opens the Guides tab when no hash is present', () => {
    expect(parseGuideFromSearch('?guide=kobo')).toBe('kobo');
    expect(parseGuideFromSearch('?guide=other')).toBeNull();
    expect(resolveInitialTab('', '?guide=kindle')).toBe('guides');
    expect(resolveInitialTab('#/requests', '?guide=kindle')).toBe('requests');
    expect(resolveInitialTab('', '')).toBe('discover');
  });
});

describe('GuidesView', () => {
  it('renders the Copy button, sender, and limits for Kobo', () => {
    const html = renderToStaticMarkup(
      <GuidesView
        config={config}
        loading={false}
        error={null}
        initialGuide="kobo"
        onOpenAccountSection={vi.fn()}
      />,
    );
    expect(html).toContain('Copy');
    expect(html).toContain('books@example.com');
    expect(html).toContain('200 MB');
    expect(html).toContain('50 MB');
  });

  it('shows the not-configured callout and hides the copy box when sending is off', () => {
    const html = renderToStaticMarkup(
      <GuidesView
        config={{ senderEmail: null, ereaderSendingEnabled: false, maxAttachmentMb: 50, authenticatorRecommended: true }}
        loading={false}
        error={null}
        initialGuide="kindle"
        onOpenAccountSection={vi.fn()}
      />,
    );
    expect(html).toContain("Email sending isn&#x27;t set up on this server");
    expect(html).not.toContain('Copy sender address');
  });
});
