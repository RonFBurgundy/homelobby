import type Database from 'better-sqlite3';
import type { OnboardingTemplate } from './types.js';

export const TRACKSEERR_PICKS_TEMPLATE_ID = 'trackseerr.discover-picks';

function hasEnabledService(ctxDb: Database.Database, slug: string): boolean {
  const row = ctxDb
    .prepare<[string], { enabled: number }>('SELECT enabled FROM services WHERE slug = ?')
    .get(slug);
  return row?.enabled === 1;
}

export const trackseerrPicksTemplate: OnboardingTemplate = {
  id: TRACKSEERR_PICKS_TEMPLATE_ID,
  serviceSlug: 'trackseerr',
  featureIds: ['music'],
  placements: ['discover', 'discover:music'],
  defaultTitle: 'Make Discover yours',
  defaultBody:
    'Pick a few artists you love and Discover will tailor mixes, new releases and recommendations to your taste.',
  actionLabel: 'Pick artists',
  action: { type: 'flow', flow: 'music.artist-picker' },
  enabledByDefault: true,
  isApplicable: (ctx) => ctx.providers.trackseerr?.isConfigured === true,
  async isComplete(ctx): Promise<boolean> {
    const trackseerr = ctx.providers.trackseerr;
    if (!trackseerr?.isConfigured) {
      return false;
    }
    const favorites = await trackseerr.getFavoriteArtists(ctx.user, { signal: ctx.signal });
    return favorites.onboardingDone || favorites.artists.length > 0;
  },
  async onDismiss(ctx): Promise<void> {
    const trackseerr = ctx.providers.trackseerr;
    if (trackseerr?.isConfigured) {
      await trackseerr.skipOnboarding(ctx.user);
    }
  },
};

export const trackseerrListenbrainzTemplate: OnboardingTemplate = {
  id: 'trackseerr.listenbrainz',
  serviceSlug: 'trackseerr',
  featureIds: ['music'],
  placements: ['music'],
  defaultTitle: 'Set up scrobbling',
  defaultBody:
    'Turn on scrobbling with **Last.fm** or **ListenBrainz** to track what you play and get sharper music recommendations.',
  actionLabel: 'Open music settings',
  action: { type: 'route', route: '#/account' },
  enabledByDefault: true,
  isApplicable: (ctx) => ctx.providers.trackseerr?.isConfigured === true,
  async isComplete(ctx): Promise<boolean> {
    const trackseerr = ctx.providers.trackseerr;
    if (!trackseerr?.isConfigured) {
      return false;
    }
    const config = await trackseerr.getScrobbleConfig(ctx.user, { signal: ctx.signal });
    // Upstream errors (user not provisioned yet, 401/404) propagate: the
    // onboarding service logs them at warn and treats the card as incomplete.
    return (
      config?.scrobblingEnabled === true && (config.lastfmConnected || config.listenbrainzConnected)
    );
  },
};

export const plexPlexampTemplate: OnboardingTemplate = {
  id: 'plex.plexamp',
  serviceSlug: 'plex',
  featureIds: ['music'],
  placements: ['music'],
  defaultTitle: 'Get Plexamp',
  defaultBody: 'For the best listening experience, use Plexamp, the dedicated Plex music player.',
  actionLabel: 'Get Plexamp',
  action: { type: 'link', url: 'https://apps.apple.com/app/plexamp/id1452214826' },
  extraLinks: [
    { label: 'Android', url: 'https://play.google.com/store/apps/details?id=tv.plex.labs.plexamp' },
    { label: 'Desktop', url: 'https://www.plex.tv/plexamp/' },
  ],
  enabledByDefault: true,
  isApplicable: (ctx) => hasEnabledService(ctx.db, 'plex'),
};

export const calibreWebEreaderTemplate: OnboardingTemplate = {
  id: 'calibre-web.ereader-email',
  serviceSlug: 'calibre-web',
  featureIds: ['ereader_delivery'],
  placements: ['books', 'discover:books'],
  defaultTitle: 'Send books to your Kindle or Kobo',
  defaultBody:
    'Add your e-reader email once and send any book to your device in a tap. The guide walks you through it.',
  actionLabel: 'Open the guide',
  action: { type: 'guide', guide: 'kindle' },
  enabledByDefault: true,
  isApplicable: (ctx) => ctx.providers.bookLibrary?.isConfigured === true,
  isComplete: (ctx) => {
    const row = ctx.db
      .prepare<[number], { n: number }>('SELECT COUNT(*) AS n FROM user_ereader_devices WHERE user_id = ?')
      .get(ctx.user.id);
    return (row?.n ?? 0) > 0;
  },
};

export const builtInOnboardingTemplates: readonly OnboardingTemplate[] = [
  trackseerrPicksTemplate,
  trackseerrListenbrainzTemplate,
  plexPlexampTemplate,
  calibreWebEreaderTemplate,
];
