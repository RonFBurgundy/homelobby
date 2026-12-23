import {
  BANNER_BODY_MAX,
  BANNER_TITLE_MAX,
  type Announcement,
  type AnnouncementInput,
  type BannerSeverity,
} from '@homelobby/shared';

/** Editor state. Window fields hold `datetime-local` text (local time), empty for "no limit". */
export interface AnnouncementDraft {
  readonly severity: BannerSeverity;
  readonly title: string;
  readonly body: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly dismissible: boolean;
}

export const EMPTY_ANNOUNCEMENT_DRAFT: AnnouncementDraft = {
  severity: 'info',
  title: '',
  body: '',
  startsAt: '',
  endsAt: '',
  dismissible: true,
};

const pad = (n: number): string => String(n).padStart(2, '0');

/** ISO instant to `YYYY-MM-DDTHH:mm` in local time; empty when null or unparseable. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInput(text: string): string | null {
  if (text.trim() === '') return null;
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function draftFromAnnouncement(a: Announcement): AnnouncementDraft {
  return {
    severity: a.severity,
    title: a.title,
    body: a.body,
    startsAt: toLocalInput(a.startsAt),
    endsAt: toLocalInput(a.endsAt),
    dismissible: a.dismissible,
  };
}

/** A user-facing problem with the draft, or null when it can be saved. */
export function validateDraft(draft: AnnouncementDraft): string | null {
  const title = draft.title.trim();
  if (title === '') return 'Add a title.';
  if (title.length > BANNER_TITLE_MAX) return `The title can be at most ${BANNER_TITLE_MAX} characters.`;
  if (draft.body.trim().length > BANNER_BODY_MAX) return `The message can be at most ${BANNER_BODY_MAX} characters.`;
  if (draft.startsAt.trim() !== '' && fromLocalInput(draft.startsAt) === null) return 'The start is not a valid date.';
  if (draft.endsAt.trim() !== '' && fromLocalInput(draft.endsAt) === null) return 'The end is not a valid date.';
  const start = fromLocalInput(draft.startsAt);
  const end = fromLocalInput(draft.endsAt);
  if (start !== null && end !== null && Date.parse(end) <= Date.parse(start)) return 'The end must be after the start.';
  return null;
}

export function inputFromDraft(draft: AnnouncementDraft): AnnouncementInput {
  return {
    severity: draft.severity,
    title: draft.title.trim(),
    body: draft.body.trim(),
    startsAt: fromLocalInput(draft.startsAt),
    endsAt: fromLocalInput(draft.endsAt),
    dismissible: draft.dismissible,
  };
}
