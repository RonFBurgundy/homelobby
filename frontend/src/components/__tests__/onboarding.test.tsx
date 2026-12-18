import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { OnboardingAdminTemplate, OnboardingCard } from '@homelobby/shared';
import {
  bodyCounter,
  buildTemplateUpdate,
  classifyLink,
  consumePendingOnboardingGuide,
  draftFromTemplate,
  getOnboardingFlow,
  isDraftDirty,
  parseLimitedMarkdown,
  placementForDiscoverFilter,
  registerOnboardingFlow,
  removeCard,
  renderLimitedMarkdown,
  resetDraftField,
  resolveCardAction,
  titleCounter,
  validateDraft,
} from '../../onboarding';
import { OnboardingCardView } from '../ui';

function md(text: string): string {
  return renderToStaticMarkup(<div>{renderLimitedMarkdown(text)}</div>);
}

const card: OnboardingCard = {
  id: 'trackseerr.discover-picks',
  serviceSlug: 'trackseerr',
  placement: 'discover',
  title: 'Make Discover yours',
  body: 'Pick **a few** artists.\n\n- one\n- two',
  actionLabel: 'Pick artists',
  action: { type: 'flow', flow: 'music.artist-picker' },
  dismissible: true,
};

const template: OnboardingAdminTemplate = {
  id: 'plex.plexamp',
  placements: ['music'],
  title: 'Custom title',
  defaultTitle: 'Default title',
  body: 'Default body',
  defaultBody: 'Default body',
  enabled: true,
  enabledByDefault: true,
  titleOverridden: true,
  bodyOverridden: false,
  applicable: true,
};

describe('limited markdown renderer', () => {
  it('renders bold, italic, paragraphs and lists', () => {
    const html = md('Hello **bold** and *it*\n\n- a\n- b');
    expect(html).toContain('<strong');
    expect(html).toContain('>bold</strong>');
    expect(html).toContain('<em>it</em>');
    expect(html).toContain('<ul');
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html.match(/<p /g)).toHaveLength(1);
  });

  it('keeps HTML and script tags as literal escaped text', () => {
    const html = md('<script>alert(1)</script> <img src=x onerror=alert(1)>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
  });

  it('does not render javascript: links as links', () => {
    const html = md('[click](javascript:alert(1))');
    expect(html).not.toContain('<a');
    expect(html).not.toContain('href');
    expect(html).toContain('click');
  });

  it('renders external https links with noopener noreferrer and new tab', () => {
    const html = md('[docs](https://example.com/a)');
    expect(html).toContain('href="https://example.com/a"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('renders internal #/ links without target and rejects http and data urls', () => {
    const html = md('[guides](#/guides)');
    expect(html).toContain('href="#/guides"');
    expect(html).not.toContain('target=');
    expect(classifyLink('http://example.com')).toBeNull();
    expect(classifyLink('data:text/html,x')).toBeNull();
    expect(classifyLink('#/guides')).toEqual({ external: false, href: '#/guides' });
  });

  it('parses blocks', () => {
    const blocks = parseLimitedMarkdown('one\ntwo\n\n- x');
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'list']);
  });
});

describe('flow registry and card action', () => {
  it('uses a registered handler and hides the action for unknown flows', () => {
    const handler = vi.fn();
    expect(resolveCardAction(card)).toBeNull();
    const unregister = registerOnboardingFlow('music.artist-picker', handler);
    const run = resolveCardAction(card);
    expect(run).not.toBeNull();
    run?.();
    expect(handler).toHaveBeenCalledTimes(1);
    unregister();
    expect(getOnboardingFlow('music.artist-picker')).toBeUndefined();
  });

  it('guide and link actions are always runnable; no pending guide by default', () => {
    expect(resolveCardAction({ ...card, action: { type: 'guide', guide: 'kindle' } })).not.toBeNull();
    expect(
      resolveCardAction({ ...card, action: { type: 'link', url: 'https://example.com' } }),
    ).not.toBeNull();
    expect(consumePendingOnboardingGuide()).toBeNull();
  });
});

describe('OnboardingCardView', () => {
  it('renders title, body, action and dismiss when the flow is registered', () => {
    const unregister = registerOnboardingFlow('music.artist-picker', () => undefined);
    const html = renderToStaticMarkup(
      <OnboardingCardView card={card} canDismiss onDismiss={() => undefined} />,
    );
    unregister();
    expect(html).toContain('aria-label="Make Discover yours"');
    expect(html).toContain('<strong');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('Pick artists');
    expect(html).toContain('Not now');
  });

  it('hides the action for an unknown flow and the dismiss for non-dismissible cards', () => {
    const html = renderToStaticMarkup(
      <OnboardingCardView
        card={{ ...card, dismissible: false }}
        canDismiss
        onDismiss={() => undefined}
      />,
    );
    expect(html).not.toContain('Pick artists');
    expect(html).not.toContain('Not now');
  });

  it('removes a card optimistically via removeCard', () => {
    expect(removeCard([card], card.id)).toEqual([]);
  });
});

describe('placement mapping for Discover filters', () => {
  it('maps filters to placements', () => {
    expect(placementForDiscoverFilter('all')).toBe('discover');
    expect(placementForDiscoverFilter('music')).toBe('discover:music');
    expect(placementForDiscoverFilter('books')).toBe('discover:books');
    expect(placementForDiscoverFilter('movies')).toBeNull();
    expect(placementForDiscoverFilter('audiobooks')).toBeNull();
  });
});

describe('admin template helpers', () => {
  it('has no update when the draft is unchanged', () => {
    const draft = draftFromTemplate(template);
    expect(buildTemplateUpdate(template, draft)).toBeNull();
    expect(isDraftDirty(template, draft)).toBe(false);
  });

  it('sends only changed fields and null when set back to default', () => {
    const draft = { ...draftFromTemplate(template), enabled: false, body: 'New body' };
    expect(buildTemplateUpdate(template, draft)).toEqual({ enabled: false, body: 'New body' });
    const reset = resetDraftField(template, draftFromTemplate(template), 'title');
    expect(reset.title).toBe('Default title');
    expect(buildTemplateUpdate(template, reset)).toEqual({ title: null });
    const overridden = { ...template, enabled: false };
    const back = resetDraftField(overridden, draftFromTemplate(overridden), 'enabled');
    expect(buildTemplateUpdate(overridden, back)).toEqual({ enabled: null });
  });

  it('counts and validates lengths', () => {
    expect(titleCounter('abc').label).toBe('3/80');
    expect(titleCounter('x'.repeat(81)).over).toBe(true);
    expect(bodyCounter('x'.repeat(600)).over).toBe(false);
    expect(validateDraft({ enabled: true, title: ' ', body: 'b' })).toMatch(/Title/);
    expect(validateDraft({ enabled: true, title: 't', body: 'x'.repeat(601) })).toMatch(/Body/);
    expect(validateDraft({ enabled: true, title: 't', body: 'b' })).toBeNull();
  });
});
