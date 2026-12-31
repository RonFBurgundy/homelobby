import type Database from 'better-sqlite3';
import { readMfaPolicy, userHasTotp } from '../../security/mfaPolicy.js';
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
    'Pick a few artists you love and Discover will tailor mixes, new releases and recommendations to your taste. You can change these any time in Account › Music & Concerts.',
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

/** Guide pages that cards open; the frontend Guides page owns the steps. */
export const QUICK_CONNECT_GUIDE_ROUTE = '#/guides?guide=quick-connect';

export const jellyfinAppsTemplate: OnboardingTemplate = {
  id: 'jellyfin.apps',
  serviceSlug: 'jellyfin',
  placements: ['discover', 'discover:movies', 'discover:tv'],
  defaultTitle: 'Get a Jellyfin app',
  defaultBody:
    'Watch on your phone, tablet, TV or computer with a Jellyfin app. **Swiftfin** and the official app cover iPhone, iPad and Apple TV, **Findroid** is a popular Android option, and **Infuse** is a paid player for Apple devices. Your admin can tell you the server address to enter.',
  actionLabel: 'Browse Jellyfin apps',
  action: { type: 'link', url: 'https://jellyfin.org/downloads/clients/' },
  extraLinks: [
    { label: 'Swiftfin (Apple)', url: 'https://apps.apple.com/app/swiftfin/id1604098728' },
    { label: 'Android', url: 'https://play.google.com/store/apps/details?id=org.jellyfin.mobile' },
    { label: 'Findroid', url: 'https://play.google.com/store/apps/details?id=dev.jdtech.jellyfin' },
    { label: 'Quick Connect help', url: QUICK_CONNECT_GUIDE_ROUTE },
  ],
  enabledByDefault: true,
  isApplicable: (ctx) => hasEnabledService(ctx.db, 'jellyfin'),
};

export const embyAppsTemplate: OnboardingTemplate = {
  id: 'emby.apps',
  serviceSlug: 'emby',
  placements: ['discover', 'discover:movies', 'discover:tv'],
  defaultTitle: 'Get an Emby app',
  defaultBody:
    'Watch on your phone, tablet, TV or computer with the Emby apps. Sign in with your Emby account; your admin can tell you the server address to enter.',
  actionLabel: 'Browse Emby apps',
  action: { type: 'link', url: 'https://emby.media/download.html' },
  extraLinks: [
    { label: 'iPhone and iPad', url: 'https://apps.apple.com/app/emby/id992180193' },
    { label: 'Android', url: 'https://play.google.com/store/apps/details?id=com.mb.android' },
  ],
  enabledByDefault: true,
  isApplicable: (ctx) => hasEnabledService(ctx.db, 'emby'),
};

export const audiobookPlayersTemplate: OnboardingTemplate = {
  id: 'homelobby.audiobook-players',
  serviceSlug: 'homelobby',
  featureIds: ['audiobooks'],
  placements: ['audiobooks'],
  defaultTitle: 'Playing downloaded audiobooks',
  defaultBody:
    'Downloaded audiobooks are files, usually a zip of audio or a single m4b. Play them in an audiobook player: **BookPlayer** on iPhone, **Smart AudioBook Player** or **Voice** on Android, **VLC** on a computer.',
  actionLabel: 'Open the guide',
  action: { type: 'guide', guide: 'audio-players' },
  enabledByDefault: true,
};

export const podcastPlayersTemplate: OnboardingTemplate = {
  id: 'homelobby.podcast-players',
  serviceSlug: 'homelobby',
  featureIds: ['podcasts'],
  placements: ['podcasts'],
  defaultTitle: 'Playing downloaded episodes',
  defaultBody:
    'Downloaded episodes are mp3 files. Open one in any audio player, or import it into your audiobook or podcast app. There is no RSS feed to subscribe to, which keeps your server private.',
  actionLabel: 'Open the guide',
  action: { type: 'guide', guide: 'audio-players' },
  enabledByDefault: true,
};

export const comicReadersTemplate: OnboardingTemplate = {
  id: 'homelobby.comic-readers',
  serviceSlug: 'homelobby',
  featureIds: ['comics'],
  placements: ['comics'],
  defaultTitle: 'Reading downloaded comics',
  defaultBody:
    'Comics download as CBZ, CBR, EPUB or PDF files. Open them in a comic reader: **Panels** or **Chunky** on iPhone, **Mihon** or **CDisplayEx** on Android, **YACReader** on a computer.',
  actionLabel: 'Open the guide',
  action: { type: 'guide', guide: 'comic-readers' },
  enabledByDefault: true,
};

export const navidromeAppsTemplate: OnboardingTemplate = {
  id: 'navidrome.subsonic-apps',
  serviceSlug: 'navidrome',
  featureIds: ['music_library'],
  placements: ['music-library'],
  defaultTitle: 'Your music on your phone',
  defaultBody:
    'Navidrome works with Subsonic apps: **Symfonium** on Android, **substreamer** on iPhone and Android, **play:Sub** or **Amperfy** on iPhone, **Feishin** on a computer. They connect to Navidrome directly, so ask your admin how to connect from outside your home.',
  actionLabel: 'Open the guide',
  action: { type: 'guide', guide: 'subsonic-apps' },
  enabledByDefault: true,
  isApplicable: (ctx) => hasEnabledService(ctx.db, 'navidrome'),
};

export const adminAuthenticatorTemplate: OnboardingTemplate = {
  id: 'homelobby.authenticator-setup',
  serviceSlug: 'homelobby',
  placements: ['discover'],
  defaultTitle: 'Set up an authenticator app',
  defaultBody:
    'Admins on this site sign in with a code from an authenticator app. The guide helps you pick an app and set it up.',
  actionLabel: 'Open the guide',
  action: { type: 'guide', guide: 'authenticator' },
  enabledByDefault: true,
  isApplicable: (ctx) =>
    ctx.user.role === 'admin' && readMfaPolicy(ctx.db).requireAdminMfa && !userHasTotp(ctx.db, ctx.user.id),
};

export const builtInOnboardingTemplates: readonly OnboardingTemplate[] = [
  trackseerrPicksTemplate,
  trackseerrListenbrainzTemplate,
  plexPlexampTemplate,
  calibreWebEreaderTemplate,
  jellyfinAppsTemplate,
  embyAppsTemplate,
  audiobookPlayersTemplate,
  podcastPlayersTemplate,
  comicReadersTemplate,
  navidromeAppsTemplate,
  adminAuthenticatorTemplate,
];
