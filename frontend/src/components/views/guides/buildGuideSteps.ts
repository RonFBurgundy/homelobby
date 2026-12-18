import type { GuidesConfigResponse } from '@homelobby/shared';

export type GuideId = 'kindle' | 'kobo';
export type GuideActionId = 'open-ereaders';
export type GuideSectionId = 'stack' | 'usb';

export const ASK_ADMIN_SENDER_TEXT = "Ask your admin for Home Lobby's sender address";
export const KOBO_MAX_FILE_MB = 200;

export interface GuideStep {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly section?: GuideSectionId;
  readonly action?: GuideActionId;
}

export interface GuideSection {
  readonly id: GuideSectionId;
  readonly heading: string;
}

export const KOBO_SECTIONS: ReadonlyArray<GuideSection> = [
  { id: 'stack', heading: 'With Kobo Stack' },
  { id: 'usb', heading: 'Without Kobo Stack' },
];

export function isGuideId(value: string | null | undefined): value is GuideId {
  return value === 'kindle' || value === 'kobo';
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

/**
 * Pure content builder for the Kindle and Kobo setup guides. Templated with
 * the admin-configured sender address and attachment limit.
 */
export function buildGuideSteps(guide: GuideId, config: GuidesConfigResponse): GuideStep[] {
  return guide === 'kindle' ? kindleSteps(config) : koboSteps(config);
}
