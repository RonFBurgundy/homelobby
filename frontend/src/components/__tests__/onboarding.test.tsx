import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { OnboardingAdminTemplate, OnboardingCard } from '@homelobby/shared';
import {
  actionIsEditable,
  bodyCounter,
  buildCreatePayload,
  buildTemplateUpdate,
  classifyLink,
  consumePendingOnboardingGuide,
  draftFromTemplate,
  emptyNewCardDraft,
  getOnboardingFlow,
  isDraftDirty,
  parseLimitedMarkdown,
  placementForDiscoverFilter,
  registerOnboardingFlow,
  removeCard,
  renderLimitedMarkdown,
  resetDraftField,
  resolveCardAction,
  slugifyOnboardingId,
  titleCounter,
  validateDraft,
  validateNewCardDraft,
} from '../../onboarding';
import {
  createAdminOnboardingTemplate,
  deleteAdminOnboardingTemplate,
} from '../../services/onboardingApi';
import { OnboardingCardView } from '../ui';
import {
  AdminOnboardingSection,
  NewCardForm,
  TemplateEditor,
} from '../views/AdminOnboardingSection';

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
  actionLabel: 'Get Plexamp',
  defaultActionLabel: 'Get Plexamp',
  action: { type: 'link', url: 'https://apps.apple.com/app/plexamp/id1452214826' },
  defaultAction: { type: 'link', url: 'https://apps.apple.com/app/plexamp/id1452214826' },
  actionOverridden: false,
  extraLinks: [],
  defaultExtraLinks: [],
  extraLinksOverridden: false,
  custom: false,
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

  it('renders extraLinks on a card as secondary tape-deck buttons', () => {
    const html = renderToStaticMarkup(
      <OnboardingCardView
        card={{
          ...card,
          extraLinks: [
            { label: 'Get the App', url: 'https://example.com/app' },
            { label: 'Open Guides', url: '#/guides' },
          ],
        }}
        canDismiss
        onDismiss={() => undefined}
      />,
    );
    expect(html).toContain('Get the App');
    expect(html).toContain('Open Guides');
    expect(html).toContain('tape-deck-btn h-9 px-3 text-micro text-neutral-300');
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
    const withPlacements = { ...draftFromTemplate(template), placements: ['discover', 'music'] as const };
    expect(buildTemplateUpdate(template, { ...withPlacements, placements: [...withPlacements.placements] })).toEqual({
      placements: ['discover', 'music'],
    });
  });

  it('counts and validates lengths', () => {
    const base = draftFromTemplate(template);
    expect(titleCounter('abc').label).toBe('3/80');
    expect(titleCounter('x'.repeat(81)).over).toBe(true);
    expect(bodyCounter('x'.repeat(600)).over).toBe(false);
    expect(validateDraft({ ...base, title: ' ', body: 'b' })).toMatch(/Title/);
    expect(validateDraft({ ...base, title: 't', body: 'x'.repeat(601) })).toMatch(/Body/);
    expect(validateDraft({ ...base, actionLabel: ' ' })).toMatch(/Primary button label/);
    expect(validateDraft({ ...base, action: { type: 'link', url: 'http://bad.example' } })).toMatch(
      /https:\/\//,
    );
    expect(validateDraft({ ...base, action: { type: 'route', route: 'bad' } })).toMatch(/#\//);
    expect(validateDraft({ ...base, placements: [] })).toMatch(/Select 1 to/);
    expect(validateDraft({ ...base, title: 't', body: 'b' })).toBeNull();
  });

  it('handles actionLabel, action, and extraLinks updates and resets', () => {
    const overridden: OnboardingAdminTemplate = {
      ...template,
      actionLabel: 'Custom label',
      action: { type: 'route', route: '#/music' },
      actionOverridden: true,
      extraLinks: [{ label: 'Docs', url: 'https://example.com/docs' }],
      extraLinksOverridden: true,
    };
    const draft = draftFromTemplate(overridden);
    expect(buildTemplateUpdate(overridden, draft)).toBeNull();

    const edited = {
      ...draft,
      actionLabel: 'Edited label',
      action: { type: 'link' as const, url: 'https://example.com/new' },
      extraLinks: [{ label: 'FAQ', url: '#/guides' }],
    };
    expect(buildTemplateUpdate(overridden, edited)).toEqual({
      actionLabel: 'Edited label',
      action: { type: 'link', url: 'https://example.com/new' },
      extraLinks: [{ label: 'FAQ', url: '#/guides' }],
    });

    const resetAction = resetDraftField(overridden, draft, 'action');
    const resetLabel = resetDraftField(overridden, resetAction, 'actionLabel');
    const resetLinks = resetDraftField(overridden, resetLabel, 'extraLinks');
    expect(buildTemplateUpdate(overridden, resetLinks)).toEqual({
      actionLabel: null,
      action: null,
      extraLinks: null,
    });
  });

  it('identifies editable actions and builds create payloads', () => {
    expect(actionIsEditable({ type: 'link', url: 'https://example.com' })).toBe(true);
    expect(actionIsEditable({ type: 'route', route: '#/account' })).toBe(true);
    expect(actionIsEditable({ type: 'flow', flow: 'music.artist-picker' })).toBe(false);
    expect(actionIsEditable({ type: 'guide', guide: 'kindle' })).toBe(false);
    expect(slugifyOnboardingId('Get the Plex App!')).toBe('get-the-plex-app');

    const draft = {
      ...emptyNewCardDraft(),
      id: 'get-plex',
      serviceSlug: 'plex',
      placements: ['discover' as const, 'music' as const],
      title: 'Get Plex',
      body: 'Install the client.',
      actionLabel: 'Download',
      action: { type: 'link' as const, url: 'https://plex.tv/downloads' },
      extraLinks: [{ label: 'Guide', url: '#/guides' }],
    };
    expect(validateNewCardDraft(draft)).toBeNull();
    expect(buildCreatePayload(draft)).toEqual({
      id: 'get-plex',
      serviceSlug: 'plex',
      placements: ['discover', 'music'],
      title: 'Get Plex',
      body: 'Install the client.',
      actionLabel: 'Download',
      action: { type: 'link', url: 'https://plex.tv/downloads' },
      extraLinks: [{ label: 'Guide', url: '#/guides' }],
      enabled: true,
    });
  });
});

describe('AdminOnboardingSection authoring UI', () => {
  it('renders editable action fields for link/route templates with actionOverridden', () => {
    const html = renderToStaticMarkup(
      <TemplateEditor
        template={{
          ...template,
          actionOverridden: true,
          actionLabel: 'Open Plexamp',
          extraLinks: [{ label: 'iOS', url: 'https://apps.apple.com/app/id1' }],
        }}
        csrfToken="csrf-1"
        onSaved={() => undefined}
        onDeleted={() => undefined}
      />,
    );
    expect(html).toContain('Primary button label');
    expect(html).toContain('name="actionType"');
    expect(html).toContain('name="actionTarget"');
    expect(html).toContain('Extra links');
    expect(html).toContain('Add Link');
    expect(html).not.toContain('Action is fixed');
  });

  it('shows Action is fixed and hides editable action fields for flow/guide templates', () => {
    const flowHtml = renderToStaticMarkup(
      <TemplateEditor
        template={{
          ...template,
          action: { type: 'flow', flow: 'music.artist-picker' },
          defaultAction: { type: 'flow', flow: 'music.artist-picker' },
        }}
        csrfToken="csrf-1"
        onSaved={() => undefined}
        onDeleted={() => undefined}
      />,
    );
    expect(flowHtml).toContain('Action is fixed');
    expect(flowHtml).not.toContain('name="actionTarget"');
    expect(flowHtml).not.toContain('Primary button label');

    const guideHtml = renderToStaticMarkup(
      <TemplateEditor
        template={{
          ...template,
          action: { type: 'guide', guide: 'kindle' },
          defaultAction: { type: 'guide', guide: 'kindle' },
        }}
        csrfToken="csrf-1"
        onSaved={() => undefined}
        onDeleted={() => undefined}
      />,
    );
    expect(guideHtml).toContain('Action is fixed');
    expect(guideHtml).not.toContain('name="actionTarget"');
  });

  it('renders Delete button only for custom templates and New card button in section header', () => {
    const customHtml = renderToStaticMarkup(
      <TemplateEditor
        template={{ ...template, custom: true }}
        csrfToken="csrf-1"
        onSaved={() => undefined}
        onDeleted={() => undefined}
      />,
    );
    expect(customHtml).toContain('>Delete<');
    expect(customHtml).toContain('name="placement-discover"');
    expect(customHtml).not.toContain('Placements: music');

    const builtinHtml = renderToStaticMarkup(
      <TemplateEditor
        template={template}
        csrfToken="csrf-1"
        onSaved={() => undefined}
        onDeleted={() => undefined}
      />,
    );
    expect(builtinHtml).not.toContain('>Delete<');
    expect(builtinHtml).toContain('Placements: music');
    expect(builtinHtml).not.toContain('name="placement-discover"');

    const sectionHtml = renderToStaticMarkup(<AdminOnboardingSection csrfToken="csrf-1" />);
    expect(sectionHtml).toContain('New card');

    const formHtml = renderToStaticMarkup(
      <NewCardForm csrfToken="csrf-1" onCreated={() => undefined} onCancel={() => undefined} />,
    );
    expect(formHtml).toContain('Create card');
    expect(formHtml).toContain('name="serviceSlug"');
    expect(formHtml).toContain('name="placement-discover"');
  });

  it('calls POST /api/admin/onboarding and DELETE /api/admin/onboarding/:id with CSRF token', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ services: [] }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const payload = {
      id: 'custom-card',
      serviceSlug: 'plex',
      placements: ['discover' as const],
      title: 'Custom Card',
      body: 'Welcome!',
      actionLabel: 'Open',
      action: { type: 'link' as const, url: 'https://example.com' },
      enabled: true,
    };
    const created = await createAdminOnboardingTemplate(
      payload,
      'csrf-secret',
      fetchMock as unknown as typeof fetch,
    );
    expect(created).toEqual({ services: [] });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/onboarding',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf-secret' },
        body: JSON.stringify(payload),
      }),
    );

    await deleteAdminOnboardingTemplate('custom-card', 'csrf-secret', fetchMock as unknown as typeof fetch);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/onboarding/custom-card',
      expect.objectContaining({
        method: 'DELETE',
        headers: { 'X-CSRF-Token': 'csrf-secret' },
      }),
    );
  });
});
