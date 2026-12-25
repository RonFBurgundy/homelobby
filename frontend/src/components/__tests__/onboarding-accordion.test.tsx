import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { OnboardingAdminResponse, OnboardingAdminTemplate } from '@homelobby/shared';
import {
  AdminOnboardingSection,
  NewCardForm,
  TemplateEditor,
  nextOpenTemplateId,
} from '../views/AdminOnboardingSection';

function makeTemplate(overrides: Partial<OnboardingAdminTemplate> = {}): OnboardingAdminTemplate {
  return {
    id: 'plex.apps',
    placements: ['discover', 'services'],
    applicable: true,
    custom: false,
    enabled: true,
    enabledByDefault: true,
    title: 'Watch on any screen',
    body: 'Install the Plex app on your phone.\nSecond line of details.',
    actionLabel: 'Get the apps',
    action: { type: 'link', url: 'https://www.plex.tv/apps-devices/' },
    extraLinks: [],
    defaultTitle: 'Watch on any screen',
    defaultBody: 'Install the Plex app on your phone.\nSecond line of details.',
    defaultActionLabel: 'Get the apps',
    defaultAction: { type: 'link', url: 'https://www.plex.tv/apps-devices/' },
    defaultExtraLinks: [],
    titleOverridden: false,
    bodyOverridden: false,
    actionOverridden: false,
    extraLinksOverridden: false,
    ...overrides,
  };
}

const sampleResponse: OnboardingAdminResponse = {
  services: [
    {
      serviceSlug: 'plex',
      templates: [
        makeTemplate(),
        makeTemplate({
          id: 'plex.requests',
          placements: ['requests'],
          enabled: false,
          title: 'Request missing titles',
          body: 'Use Discover to request anything missing.',
        }),
      ],
    },
  ],
};

describe('nextOpenTemplateId', () => {
  it('opens a collapsed row when nothing is open', () => {
    expect(nextOpenTemplateId(null, 'plex.apps', false)).toBe('plex.apps');
    expect(nextOpenTemplateId(null, 'plex.apps', true)).toBe('plex.apps');
  });

  it('closes the open row when clean and switches cleanly when another is requested', () => {
    expect(nextOpenTemplateId('plex.apps', 'plex.apps', false)).toBeNull();
    expect(nextOpenTemplateId('plex.apps', 'plex.requests', false)).toBe('plex.requests');
  });

  it('returns confirm when switching or closing while dirty', () => {
    expect(nextOpenTemplateId('plex.apps', 'plex.requests', true)).toBe('confirm');
    expect(nextOpenTemplateId('plex.apps', 'plex.apps', true)).toBe('confirm');
  });
});

describe('AdminOnboardingSection accordion', () => {
  it('renders one collapsed row per template and no editor fields initially', () => {
    const html = renderToStaticMarkup(
      <AdminOnboardingSection csrfToken="csrf-1" initialData={sampleResponse} />,
    );

    expect(html).toContain('Watch on any screen');
    expect(html).toContain('Install the Plex app on your phone.');
    expect(html).not.toContain('Second line of details.');
    expect(html).toContain('discover, services');

    expect(html).toContain('Request missing titles');
    expect(html).toContain('Use Discover to request anything missing.');
    expect(html).toContain('requests');

    // Header uses Welcome cards wording.
    expect(html).toContain('Welcome cards');
    expect(html).toContain('Cards shown to people until they act on or dismiss them.');

    // Collapsed rows show FeatureSwitch controls with Show <title> labels and collapsed Edit buttons.
    expect(html).toContain('aria-label="Show Watch on any screen"');
    expect(html).toContain('aria-label="Show Request missing titles"');
    expect(html).not.toContain('aria-label="Enable plex.apps"');
    expect(html.match(/role="switch"/g)).toHaveLength(2);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
    expect(html).not.toContain('aria-expanded="true"');

    // No TemplateEditor fields are rendered while all rows are collapsed.
    expect(html).not.toContain('name="title"');
    expect(html).not.toContain('name="body"');
    expect(html).not.toContain('aria-label="Preview"');
    expect(html).not.toContain('>Save<');
  });

  it('renders only the open template editor directly under its row', () => {
    const html = renderToStaticMarkup(
      <AdminOnboardingSection
        csrfToken="csrf-1"
        initialData={sampleResponse}
        initialOpenTemplateId="plex.requests"
      />,
    );

    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(1);
    expect(html.match(/name="title"/g)).toHaveLength(1);
    expect(html).toContain('value="Request missing titles"');
    expect(html).not.toContain('value="Watch on any screen"');
  });

  it('renders a skeleton reserving height while loading initial data and keeps create form in modal closed', () => {
    const html = renderToStaticMarkup(<AdminOnboardingSection csrfToken="csrf-1" />);
    expect(html).toContain('aria-label="Loading onboarding cards"');
    expect(html).toContain('animate-pulse');
    expect(html).not.toContain('Loading…');
    expect(html).not.toContain('New onboarding card');
    expect(html).not.toContain('role="alert"');
  });

  it('reserves fixed slots for Reset buttons and validation messages in TemplateEditor', () => {
    const html = renderToStaticMarkup(
      <TemplateEditor
        template={makeTemplate()}
        csrfToken="csrf-1"
        onSaved={() => undefined}
        onDeleted={() => undefined}
      />,
    );
    expect(html).toContain('invisible pointer-events-none');
    expect(html).toContain('min-h-[1.25rem]');
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');
  });

  it('supports modal hosting for NewCardForm with hideActions', () => {
    const html = renderToStaticMarkup(
      <NewCardForm
        csrfToken="csrf-1"
        formId="modal-new-card"
        hideActions
        onCreated={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(html).toContain('id="modal-new-card"');
    expect(html).not.toContain('Create card');
    expect(html).not.toContain('New onboarding card');
    expect(html).toContain('min-h-[1.25rem]');
  });
});
