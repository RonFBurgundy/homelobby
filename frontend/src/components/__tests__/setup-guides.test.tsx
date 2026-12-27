import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseGuideFromSearch } from '../../App';
import { createDefaultDiscoverRegistry } from '../../discover';
import { guideFromLink, placementForDiscoverFilter } from '../../onboarding';
import { AuthenticatorHelp, SecurityPanel } from '../views/account/SecurityTab';
import { GuidesView, LoginView } from '../views';
import {
  GUIDE_IDS,
  availableGuideIds,
  buildGuideSteps,
  isGuideId,
  type GuideId,
  type StaticGuideId,
} from '../views/guides';

const STATIC_GUIDES: ReadonlyArray<StaticGuideId> = [
  'getting-started',
  'report-problems',
  'spotify-history',
  'ytmusic-history',
  'audio-players',
  'comic-readers',
  'subsonic-apps',
  'authenticator',
  'quick-connect',
];

const noop = (): void => undefined;
const asyncNoop = (): Promise<void> => Promise.resolve();

function renderGuide(guide: GuideId): string {
  return renderToStaticMarkup(
    <GuidesView config={null} loading={false} error={null} initialGuide={guide} onOpenAccountSection={vi.fn()} />,
  );
}

describe('guide ids', () => {
  it('accepts every guide id and rejects unknown ones', () => {
    for (const id of GUIDE_IDS) {
      expect(isGuideId(id)).toBe(true);
      expect(parseGuideFromSearch(`?guide=${id}`)).toBe(id);
    }
    expect(parseGuideFromSearch('?guide=QUICK-CONNECT')).toBe('quick-connect');
    expect(parseGuideFromSearch('?guide=nope')).toBeNull();
    expect(parseGuideFromSearch('?guide=')).toBeNull();
    expect(parseGuideFromSearch('')).toBeNull();
    expect(isGuideId(null)).toBe(false);
  });

  it('reads in-app guide links', () => {
    expect(guideFromLink('#/guides?guide=quick-connect')).toBe('quick-connect');
    expect(guideFromLink('#/account')).toBeNull();
    expect(guideFromLink('#/guides?guide=a&x=1')).toBeNull();
  });
});

describe('Discover onboarding placements', () => {
  it('give Movies and TV their own card placement for server app cards', () => {
    const registry = createDefaultDiscoverRegistry();
    const hasOnboarding = (id: string): boolean => registry.getFilter(id)?.hasOnboarding === true;
    expect(placementForDiscoverFilter('movies', hasOnboarding)).toBe('discover:movies');
    expect(placementForDiscoverFilter('tv', hasOnboarding)).toBe('discover:tv');
    expect(placementForDiscoverFilter('all', hasOnboarding)).toBe('discover');
  });
});

describe('availableGuideIds', () => {
  it('starts GUIDE_IDS with getting-started and report-problems', () => {
    expect(GUIDE_IDS.slice(0, 2)).toEqual(['getting-started', 'report-problems']);
  });

  it('offers feature guides only with their feature, Quick Connect only when offered, and the authenticator only when recommended', () => {
    expect(availableGuideIds(new Set(), false, true)).toEqual(['getting-started', 'authenticator']);
    expect(availableGuideIds(new Set(), false, false)).toEqual(['getting-started']);
    expect(availableGuideIds(new Set(['issues']), false, false)).toEqual(['getting-started', 'report-problems']);
    expect(availableGuideIds(new Set(['ereader_delivery']), false, true)).toEqual([
      'getting-started',
      'kindle',
      'kobo',
      'authenticator',
    ]);
    expect(availableGuideIds(new Set(['podcasts']), false, true)).toEqual([
      'getting-started',
      'audio-players',
      'authenticator',
    ]);
    expect(availableGuideIds(new Set(['podcasts']), false, false)).toEqual(['getting-started', 'audio-players']);
    expect(availableGuideIds(new Set(['audiobooks']), false, false)).toContain('audio-players');
    expect(availableGuideIds(new Set(['comics']), false, false)).toContain('comic-readers');
    expect(availableGuideIds(new Set(['music_library']), false, false)).toContain('subsonic-apps');
    expect(availableGuideIds(new Set(), false, false)).not.toContain('spotify-history');
    expect(availableGuideIds(new Set(['music']), false, false)).toContain('spotify-history');
    expect(availableGuideIds(new Set(), false, false)).not.toContain('ytmusic-history');
    expect(availableGuideIds(new Set(['music']), false, false)).toContain('ytmusic-history');
    expect(availableGuideIds(new Set(), true, true)).toEqual(['getting-started', 'authenticator', 'quick-connect']);
    expect(availableGuideIds(new Set(), true, false)).toEqual(['getting-started', 'quick-connect']);
  });
});

describe('static guides', () => {
  const config = { senderEmail: null, ereaderSendingEnabled: false, maxAttachmentMb: 50, authenticatorRecommended: true };

  it.each(STATIC_GUIDES)('%s has steps with unique ids and https links only', (guide) => {
    const steps = buildGuideSteps(guide, config);
    expect(steps.length).toBeGreaterThanOrEqual(3);
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    for (const link of steps.flatMap((s) => s.links ?? [])) {
      expect(link.url.startsWith('https://')).toBe(true);
      expect(link.label.length).toBeGreaterThan(0);
    }
  });

  it.each(STATIC_GUIDES)('%s renders every step without server config', (guide) => {
    const html = renderGuide(guide);
    for (const step of buildGuideSteps(guide, config)) {
      expect(html).toContain(step.title.replace(/'/g, '&#x27;'));
    }
    expect(html).not.toContain('Loading guide');
  });

  it('renders Getting started and Report a problem with their headings and first step titles', () => {
    const gettingStarted = renderGuide('getting-started');
    expect(gettingStarted).toContain('Getting started');
    expect(gettingStarted).toContain('Find your way around');
    expect(gettingStarted).toContain('Sign in once');

    const reportProblems = renderGuide('report-problems');
    expect(reportProblems).toContain('Report a problem');
    expect(reportProblems).toContain('Tell the admin when something is wrong');
    expect(reportProblems).toContain('Report it here');

    const spotifyHistory = renderGuide('spotify-history');
    expect(spotifyHistory).toContain('Spotify history');
    expect(spotifyHistory).toContain('Bring your Spotify history');
    expect(spotifyHistory).toContain('Why bother');

    const ytmusicHistory = renderGuide('ytmusic-history');
    expect(ytmusicHistory).toContain('YouTube Music history');
    expect(ytmusicHistory).toContain('Bring your YouTube Music history');
    expect(ytmusicHistory).toContain('Open Google Takeout');
  });

  it('lists the recommended apps with official links', () => {
    expect(renderGuide('audio-players')).toContain('BookPlayer');
    expect(renderGuide('audio-players')).toContain('https://www.videolan.org/vlc/');
    expect(renderGuide('comic-readers')).toContain('YACReader');
    expect(renderGuide('subsonic-apps')).toContain('how to connect from outside');
    expect(renderGuide('authenticator')).toContain('recovery codes');
    expect(renderGuide('quick-connect')).toContain('5 minutes');
  });

  it('opens Account Security from the authenticator guide', () => {
    expect(renderGuide('authenticator')).toContain('Open security');
  });

  it('falls back to the first offered guide when the requested one is not available', () => {
    const html = renderToStaticMarkup(
      <GuidesView
        config={null}
        loading={false}
        error={null}
        initialGuide="quick-connect"
        guides={['authenticator']}
        onOpenAccountSection={vi.fn()}
      />,
    );
    expect(html).toContain('Set up an authenticator app');
    expect(html).not.toContain('Quick Connect');
  });

  it('shows the e-reader loading state only on e-reader guides', () => {
    const html = (guide: GuideId): string =>
      renderToStaticMarkup(
        <GuidesView config={null} loading error={null} initialGuide={guide} onOpenAccountSection={vi.fn()} />,
      );
    expect(html('kindle')).toContain('Loading guide');
    expect(html('authenticator')).not.toContain('Loading guide');
  });
});

describe('Quick Connect help on the sign-in page', () => {
  function login(providers: ReadonlyArray<{ id: string; label: string; kind: 'redirect' | 'code' | 'credentials' }>): string {
    return renderToStaticMarkup(
      <LoginView
        status="unauthenticated"
        authUrl={null}
        error={null}
        providers={providers}
        onSignIn={noop}
        onCredentials={asyncNoop}
        onCancel={noop}
      />,
    );
  }

  it('shows "How does this work?" only with the Quick Connect provider', () => {
    const withQc = login([{ id: 'jellyfin-quickconnect', label: 'Jellyfin Quick Connect', kind: 'code' }]);
    expect(withQc).toContain('How does this work?');
    expect(withQc).toContain('6-digit code');
    expect(login([{ id: 'other-code', label: 'Other', kind: 'code' }])).not.toContain('How does this work?');
    expect(login([{ id: 'plex', label: 'Plex', kind: 'redirect' }])).not.toContain('How does this work?');
  });
});

describe('Security tab setup help', () => {
  it('offers the guide inline when the authenticator is off, including on the required screen', () => {
    const props = {
      pending: false,
      error: null,
      onBegin: noop,
      onConfirm: noop,
      onCancelSetup: noop,
      onDismissCodes: noop,
      onAsk: noop,
      onCancelAsk: noop,
      onProof: noop,
    };
    const off = renderToStaticMarkup(<SecurityPanel view={{ kind: 'off' }} required {...props} />);
    expect(off).toContain('How do I set this up?');
    expect(off).toContain('2FAS');
    const on = renderToStaticMarkup(
      <SecurityPanel view={{ kind: 'on', recoveryCodesRemaining: 3 }} {...props} />,
    );
    expect(on).not.toContain('How do I set this up?');
    expect(renderToStaticMarkup(<AuthenticatorHelp />)).toContain('If you lose your phone');
    const hidden = renderToStaticMarkup(<SecurityPanel view={{ kind: 'off' }} showHelp={false} {...props} />);
    expect(hidden).not.toContain('How do I set this up?');
    expect(hidden).toContain('Set up authenticator app');
  });
});
