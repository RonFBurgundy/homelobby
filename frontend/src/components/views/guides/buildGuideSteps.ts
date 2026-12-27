import type { GuidesConfigResponse } from '@homelobby/shared';

export type EreaderGuideId = 'kindle' | 'kobo';
export type StaticGuideId =
  | 'getting-started'
  | 'report-problems'
  | 'spotify-history'
  | 'ytmusic-history'
  | 'audio-players'
  | 'comic-readers'
  | 'subsonic-apps'
  | 'authenticator'
  | 'quick-connect';
export type GuideId = EreaderGuideId | StaticGuideId;
export type GuideActionId = 'open-ereaders' | 'open-security';

/** Every guide id, in tab order. */
export const GUIDE_IDS: ReadonlyArray<GuideId> = [
  'getting-started',
  'report-problems',
  'spotify-history',
  'ytmusic-history',
  'kindle',
  'kobo',
  'audio-players',
  'comic-readers',
  'subsonic-apps',
  'authenticator',
  'quick-connect',
];

/** Page features that make a guide relevant; absent means the guide is for everyone. */
export const GUIDE_FEATURES: Readonly<Partial<Record<GuideId, readonly string[]>>> = {
  'report-problems': ['issues'],
  'spotify-history': ['music'],
  'ytmusic-history': ['music'],
  kindle: ['ereader_delivery'],
  kobo: ['ereader_delivery'],
  'audio-players': ['audiobooks', 'podcasts'],
  'comic-readers': ['comics'],
  'subsonic-apps': ['music_library'],
};

export const QUICK_CONNECT_PROVIDER_ID = 'jellyfin-quickconnect';

export interface GuideLink {
  readonly label: string;
  readonly url: string;
}
export type GuideSectionId = 'stack' | 'usb';

export const ASK_ADMIN_SENDER_TEXT = "Ask your admin for Home Lobby's sender address";
export const KOBO_MAX_FILE_MB = 200;

export interface GuideStep {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly section?: GuideSectionId;
  readonly action?: GuideActionId;
  /** Official download pages for the apps a step names. */
  readonly links?: ReadonlyArray<GuideLink>;
}

export interface GuideSection {
  readonly id: GuideSectionId;
  readonly heading: string;
}

export const KOBO_SECTIONS: ReadonlyArray<GuideSection> = [
  { id: 'stack', heading: 'With Kobo stack' },
  { id: 'usb', heading: 'Without Kobo stack' },
];

export function isGuideId(value: string | null | undefined): value is GuideId {
  return GUIDE_IDS.some((id) => id === value);
}

/**
 * The guides this viewer should see: those tied to a feature when one of its features is available,
 * Quick Connect only while the server offers it, and the authenticator guide only where the server
 * says this viewer's sign-in lacks a second step.
 */
export function availableGuideIds(
  features: ReadonlySet<string>,
  quickConnectOffered: boolean,
  authenticatorRecommended: boolean,
): GuideId[] {
  return GUIDE_IDS.filter((id) => {
    if (id === 'authenticator') {
      return authenticatorRecommended;
    }
    if (id === 'quick-connect') {
      return quickConnectOffered;
    }
    const required = GUIDE_FEATURES[id];
    return required === undefined || required.some((feature) => features.has(feature));
  });
}

function senderPhrase(config: GuidesConfigResponse): string {
  return config.senderEmail ?? ASK_ADMIN_SENDER_TEXT;
}

function kindleSteps(config: GuidesConfigResponse): GuideStep[] {
  const steps: GuideStep[] = [
    {
      id: 'kindle-find-address',
      title: 'Find your Send-to-Kindle address',
      text: 'On amazon.com open Account, then Manage Your Content and Devices, then Preferences, then Personal Document Settings. Your Send-to-Kindle email address for each device is listed there.',
    },
  ];
  if (config.ereaderSendingEnabled) {
    steps.push(
      {
        id: 'kindle-approve-sender',
        title: "Approve Home Lobby's sender address",
        text: `Amazon only accepts documents from approved senders. In the same Personal Document Settings page, add this address to the Approved Personal Document E-mail List: ${senderPhrase(config)}.`,
      },
      {
        id: 'kindle-add-device',
        title: 'Add your Kindle in Home Lobby',
        text: 'Open Account, then e-Readers, and add your Send-to-Kindle address as a device.',
        action: 'open-ereaders',
      },
      {
        id: 'kindle-send-book',
        title: 'Send a book from any book card',
        text: `Open a book in the Books tab and choose Send to e-Reader. EPUB and PDF work (MOBI is no longer accepted for new sends). Home Lobby sends files up to ${config.maxAttachmentMb} MB.`,
      },
    );
  }
  steps.push({
    id: 'kindle-troubleshooting',
    title: 'If the book does not arrive',
    text: `Check that the sender address is on your approved list, that the file is under ${config.maxAttachmentMb} MB, and wait a few minutes. You can also check Your Content on Amazon's Manage Your Content and Devices page.`,
  });
  return steps;
}

function koboSteps(config: GuidesConfigResponse): GuideStep[] {
  const steps: GuideStep[] = [];
  if (config.ereaderSendingEnabled) {
    steps.push(
      {
        id: 'kobo-stack-requirements',
        section: 'stack',
        title: 'What you need',
        text: `Email delivery is only available with the paid Kobo Stack subscription (Kobo Cloud), which is separate from Kobo Plus and offered in about 31 countries. It supports PDF and EPUB up to ${KOBO_MAX_FILE_MB} MB per file on the Kobo Libra Colour, Clara Colour and Clara BW (software 6.0 or later), and in the Kobo Books app (iOS 11.5+, Android 11.1+).`,
      },
      {
        id: 'kobo-stack-find-address',
        section: 'stack',
        title: 'Find your Send to Kobo address',
        text: 'Your address looks like yourname-XXXXXXXX@cloud.kobo.com. On Kobo.com open My Account, then My Books, then Upload Documents and choose the By Email tab. In the Kobo Books app, open Account, then Send to Kobo.',
      },
      {
        id: 'kobo-stack-add-device',
        section: 'stack',
        title: 'Add it as an e-Reader in Home Lobby',
        text: 'Open Account, then e-Readers, and add your Kobo address as a device.',
        action: 'open-ereaders',
      },
      {
        id: 'kobo-stack-send-book',
        section: 'stack',
        title: 'Send a book and sync',
        text: `Open a book in the Books tab and choose Send to e-Reader (Home Lobby sends files up to ${config.maxAttachmentMb} MB). Books appear in My Books after your Kobo syncs. If your book doesn't arrive, check Kobo's Send to Kobo settings for an approved-senders list, and add ${senderPhrase(config)} if there is one.`,
      },
    );
  }
  steps.push(
    {
      id: 'kobo-usb-download',
      section: 'usb',
      title: 'Download the EPUB from Home Lobby',
      text: 'Open the book in the Books tab and download the EPUB file to your computer.',
    },
    {
      id: 'kobo-usb-connect',
      section: 'usb',
      title: 'Connect your Kobo with USB',
      text: 'Plug your Kobo into the computer. It appears as a drive.',
    },
    {
      id: 'kobo-usb-copy',
      section: 'usb',
      title: 'Copy the book',
      text: 'Copy the EPUB into the root of the drive or into a folder on it.',
    },
    {
      id: 'kobo-usb-eject',
      section: 'usb',
      title: 'Eject',
      text: 'Eject the Kobo safely. It imports the book when it disconnects.',
    },
  );
  return steps;
}

const STATIC_STEPS: Readonly<Record<StaticGuideId, ReadonlyArray<GuideStep>>> = {
  'getting-started': [
    {
      id: 'gs-signin',
      title: 'Sign in once',
      text: "Use the same account you use for the media server. Home Lobby remembers you on this device. To open it like an app, use Add to Home Screen from your browser's share or menu button.",
    },
    {
      id: 'gs-discover',
      title: 'Find something',
      text: "Discover shows what's new and trending across movies, TV, music and books. The search box looks through all of it at once. A green dot on a cover means it's already in the library.",
    },
    {
      id: 'gs-request',
      title: 'Ask for it',
      text: "Open a title and press Request. You can follow it in My Requests, and you'll get a notification when it's ready.",
    },
    {
      id: 'gs-watchlist',
      title: 'Save it for later',
      text: "The bookmark button adds a title to your watchlist. If you sign in with Plex, it's your real Plex watchlist.",
    },
    {
      id: 'gs-report',
      title: 'Something wrong?',
      text: 'Press Report an issue on the title, or on the request in My Requests. The Report a problem guide has the details.',
    },
    {
      id: 'gs-notifications',
      title: 'Notifications',
      text: 'The bell at the top shows request updates and replies. In Account you can also get them by email or send them to Discord, Slack or ntfy.',
    },
  ],
  'report-problems': [
    {
      id: 'rp-where',
      title: 'Report it here',
      text: "Wrong movie, bad audio, missing subtitles, a book that won't open: report it in Home Lobby. The admin sees it right away, with the exact title.",
    },
    {
      id: 'rp-how',
      title: 'How to report',
      text: "Open the title, or the request in My Requests, and press Report an issue. Pick what's wrong and add a short note. For a TV show, pick the season and episode.",
    },
    {
      id: 'rp-follow',
      title: 'Follow up',
      text: "Your reports are on the Issues page. Some have a conversation where the admin can reply and you can answer, and you'll get a notification when they do.",
    },
    {
      id: 'rp-plex',
      title: 'Watching in Plex?',
      text: "Plex's own Report an issue button works too, and those reports show up here. Reporting in Home Lobby lets you pick the exact problem and keep a conversation going.",
    },
  ],
  'spotify-history': [
    {
      id: 'sp-why',
      title: 'Why bother',
      text: 'Your Spotify history tells Home Lobby what you actually listen to, so Discover and your taste map start out knowing your music instead of guessing.',
    },
    {
      id: 'sp-request',
      title: 'Ask Spotify for your data',
      text: "Open Spotify's privacy page and sign in. Under Download your data, tick Extended streaming history (your whole history) or Account data (the last year), then press Request data.",
      links: [{ label: 'Spotify privacy page', url: 'https://www.spotify.com/account/privacy/' }],
    },
    {
      id: 'sp-confirm',
      title: 'Confirm the email',
      text: 'Spotify sends an email to confirm the request. Open it and press the confirm button, or nothing happens.',
    },
    {
      id: 'sp-wait',
      title: 'Wait for the download',
      text: "Account data usually takes a few days. Extended streaming history can take up to 30 days. Spotify emails you a download link when it's ready, and the link stops working after a couple of weeks.",
    },
    {
      id: 'sp-download',
      title: 'Download the ZIP',
      text: "Open the email and download the ZIP. Keep it as it is; there's no need to unzip it. On a phone it goes to your Downloads or Files app.",
    },
    {
      id: 'sp-upload',
      title: 'Import it here',
      text: "In Home Lobby, open Account, then Music, then Import your listening history, and pick the ZIP. It's read on your device and only the list of plays is sent. Importing the same file again adds nothing new.",
    },
  ],
  'ytmusic-history': [
    {
      id: 'yt-takeout',
      title: 'Open Google Takeout',
      text: 'Open Google Takeout signed in to the Google account you use for YouTube Music. Press Deselect all, then tick YouTube and YouTube Music.',
      links: [{ label: 'Google Takeout', url: 'https://takeout.google.com/' }],
    },
    {
      id: 'yt-history',
      title: 'Pick only history',
      text: 'Press All YouTube data included. In the box that opens, press Deselect all, tick only history, and press OK.',
    },
    {
      id: 'yt-json',
      title: 'Choose JSON',
      text: "Press Multiple formats. Next to History, change HTML to JSON and press OK. This one matters: the HTML version can't be imported.",
    },
    {
      id: 'yt-export',
      title: 'Create the export',
      text: 'Press Next step. Choose Send download link via email, Export once and .zip, then press Create export. It usually takes minutes, sometimes a few hours.',
    },
    {
      id: 'yt-upload',
      title: 'Import it here',
      text: "When Google's email arrives, download the ZIP. In Home Lobby, open Account, then Music, then Import your listening history, and pick it. Picking just watch-history.json from inside the ZIP works too. Importing the same file again adds nothing new.",
    },
    {
      id: 'yt-notes',
      title: 'Good to know',
      text: "History only goes back to when YouTube watch history was turned on. YouTube Music doesn't record how long a song played, so skips count as listens. If you already imported Spotify history for the same years, both are kept; leave Also send to my ListenBrainz off this time if you don't want doubles there.",
    },
  ],
  'audio-players': [
    {
      id: 'audio-what',
      title: 'What you download',
      text: 'Audiobooks download as files: usually a zip of audio files, or a single m4b. Podcast episodes download as mp3 files. An audiobook player remembers your place and playback speed, so it suits both.',
    },
    {
      id: 'audio-pick',
      title: 'Pick a player',
      text: 'iPhone and iPad: BookPlayer. Android: Smart AudioBook Player or Voice. Computer: VLC.',
      links: [
        { label: 'BookPlayer (iPhone, iPad)', url: 'https://apps.apple.com/app/bookplayer/id1138219998' },
        {
          label: 'Smart AudioBook Player (Android)',
          url: 'https://play.google.com/store/apps/details?id=ak.alizandro.smartaudiobookplayer',
        },
        { label: 'Voice (Android)', url: 'https://play.google.com/store/apps/details?id=de.ph1b.audiobook' },
        { label: 'VLC (computer)', url: 'https://www.videolan.org/vlc/' },
      ],
    },
    {
      id: 'audio-open',
      title: 'Open an audiobook',
      text: 'Unzip the download if it came as a zip, then add the audio files or the folder to your player. A single m4b opens on its own.',
    },
    {
      id: 'audio-podcasts',
      title: 'Open a podcast episode',
      text: 'Open the downloaded mp3 in any audio player, or add it to your audiobook player so it keeps your place. Home Lobby has no RSS feed to subscribe to, which keeps your server private.',
    },
  ],
  'comic-readers': [
    {
      id: 'comics-what',
      title: 'What you download',
      text: 'Comics come as CBZ or CBR files (a zip or rar of page images). Some are EPUB or PDF.',
    },
    {
      id: 'comics-pick',
      title: 'Pick a reader',
      text: 'iPhone and iPad: Panels or Chunky. Android: Mihon (copy files into its Local source folder) or CDisplayEx. Computer: YACReader, or CDisplayEx on Windows.',
      links: [
        { label: 'Panels (iPhone, iPad)', url: 'https://apps.apple.com/app/panels-comic-reader/id1236567663' },
        { label: 'Chunky (iPhone, iPad)', url: 'https://apps.apple.com/app/chunky-comic-reader/id663567628' },
        { label: 'Mihon (Android)', url: 'https://mihon.app/' },
        { label: 'CDisplayEx (Android, Windows)', url: 'https://www.cdisplayex.com/' },
        { label: 'YACReader (computer)', url: 'https://www.yacreader.com/' },
      ],
    },
    {
      id: 'comics-open',
      title: 'Open a file',
      text: 'Save the download to your device, then open it from the reader, or choose the reader from the Open with or share menu.',
    },
    {
      id: 'comics-epub',
      title: 'EPUB and PDF',
      text: 'EPUB books also open in any e-reader app, and you can send them to a Kindle or Kobo. See the Kindle and Kobo guides.',
    },
  ],
  'subsonic-apps': [
    {
      id: 'subsonic-what',
      title: 'How it works',
      text: 'Navidrome speaks the Subsonic API, so any Subsonic app can play your music library on your phone.',
    },
    {
      id: 'subsonic-pick',
      title: 'Pick an app',
      text: 'Android: Symfonium. iPhone and Android: substreamer. iPhone: play:Sub or Amperfy. Computer: Feishin.',
      links: [
        { label: 'Symfonium (Android)', url: 'https://symfonium.app/' },
        { label: 'substreamer (iPhone)', url: 'https://apps.apple.com/app/substreamer/id1012991665' },
        {
          label: 'substreamer (Android)',
          url: 'https://play.google.com/store/apps/details?id=com.ghenry22.substream2',
        },
        { label: 'play:Sub (iPhone)', url: 'https://apps.apple.com/app/play-sub-music-streaming/id955329386' },
        { label: 'Amperfy (iPhone)', url: 'https://apps.apple.com/app/amperfy-music/id1530145038' },
        { label: 'Feishin (computer)', url: 'https://github.com/jeffvli/feishin' },
      ],
    },
    {
      id: 'subsonic-connect',
      title: 'Connect it',
      text: 'In the app, add a Subsonic or Navidrome server. Ask your admin for the server address and your sign-in details.',
    },
    {
      id: 'subsonic-away',
      title: 'Away from home',
      text: 'These apps connect to Navidrome directly, not through Home Lobby, so they only work where Navidrome is reachable: at home, or over your admin\'s VPN. Ask your admin how to connect from outside.',
    },
  ],
  authenticator: [
    {
      id: 'auth-pick',
      title: 'Pick an authenticator app',
      text: 'Any app that makes 6-digit codes works. Good choices are 2FAS, Aegis (Android), Ente Auth, Google Authenticator or Microsoft Authenticator. 1Password and Bitwarden can make codes too.',
      links: [
        { label: '2FAS', url: 'https://2fas.com/' },
        { label: 'Aegis (Android)', url: 'https://getaegis.app/' },
        { label: 'Ente Auth', url: 'https://ente.io/auth/' },
        { label: 'Google Authenticator (iPhone)', url: 'https://apps.apple.com/app/google-authenticator/id388497605' },
        {
          label: 'Google Authenticator (Android)',
          url: 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2',
        },
        { label: '1Password', url: 'https://1password.com/' },
        { label: 'Bitwarden', url: 'https://bitwarden.com/' },
      ],
    },
    {
      id: 'auth-start',
      title: 'Start in Home Lobby',
      text: 'Open Account, then Security, and choose Set up authenticator app.',
      action: 'open-security',
    },
    {
      id: 'auth-scan',
      title: 'Scan the QR code',
      text: 'In your authenticator app add a new account and scan the QR code. If you cannot scan it, type the key shown next to it.',
    },
    {
      id: 'auth-confirm',
      title: 'Enter a code to confirm',
      text: 'Type the 6-digit code your app shows and turn it on. The code changes every 30 seconds.',
    },
    {
      id: 'auth-recovery',
      title: 'Save your recovery codes',
      text: 'Home Lobby shows your recovery codes once. Each works one time. Keep them somewhere safe that is not only on your phone, such as a password manager.',
    },
    {
      id: 'auth-lost',
      title: 'If you lose your phone',
      text: 'Sign in with a recovery code instead of the 6-digit code, then set the app up again under Account, then Security. With no recovery codes left, ask an admin to reset your authenticator.',
    },
  ],
  'quick-connect': [
    {
      id: 'qc-start',
      title: 'Ask for a code',
      text: 'On the sign-in page choose Use Jellyfin Quick Connect. Home Lobby shows a 6-digit code.',
    },
    {
      id: 'qc-open',
      title: 'Open Quick Connect in Jellyfin',
      text: 'Use a Jellyfin app where you are already signed in. Mobile app: open the menu, then Settings, then Quick Connect. Web or desktop: open the user menu, then Quick Connect.',
    },
    {
      id: 'qc-enter',
      title: 'Enter the code',
      text: 'Type the 6-digit code from Home Lobby into Jellyfin and confirm. Home Lobby signs you in a moment later.',
    },
    {
      id: 'qc-expiry',
      title: 'If it does not work',
      text: 'The code expires after 5 minutes. Start again on the sign-in page to get a new one.',
    },
  ],
};

/** Steps for the guides that do not depend on server settings. */
export function buildStaticGuideSteps(guide: StaticGuideId): GuideStep[] {
  return [...STATIC_STEPS[guide]];
}

export function isStaticGuide(guide: GuideId): guide is StaticGuideId {
  return guide !== 'kindle' && guide !== 'kobo';
}

/**
 * Pure content builder for the setup guides. The Kindle and Kobo guides are templated with
 * the admin-configured sender address and attachment limit.
 */
export function buildGuideSteps(guide: GuideId, config: GuidesConfigResponse): GuideStep[] {
  if (isStaticGuide(guide)) {
    return buildStaticGuideSteps(guide);
  }
  return guide === 'kindle' ? kindleSteps(config) : koboSteps(config);
}
