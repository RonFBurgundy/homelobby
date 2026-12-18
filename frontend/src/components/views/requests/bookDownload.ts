import type { BookRequestRecord } from '@homelobby/shared';

export type BookDownload = NonNullable<BookRequestRecord['download']>;

export type BookDownloadTone = 'info' | 'error';

export interface BookDownloadView {
  readonly label: string;
  readonly tone: BookDownloadTone;
  /** 0-100 when a numeric progress is known, otherwise null. */
  readonly percent: number | null;
  /** Short text for the row meta (percent or status word). */
  readonly metaText: string;
  readonly detail: string | null;
}

/** Maps a Shelfmark download onto the row chip/progress view; null when nothing to show. */
export function bookDownloadView(download: BookDownload | null): BookDownloadView | null {
  if (!download) return null;
  const percent =
    download.progress === null ? null : Math.min(100, Math.max(0, Math.round(download.progress)));
  switch (download.status) {
    case 'downloading':
      return {
        label: 'Downloading',
        tone: 'info',
        percent,
        metaText: percent !== null ? `${percent}%` : 'Downloading',
        detail: null,
      };
    case 'locating':
    case 'resolving':
      return {
        label: 'Downloading',
        tone: 'info',
        percent,
        metaText: percent !== null ? `${percent}%` : download.status === 'locating' ? 'Locating' : 'Resolving',
        detail: null,
      };
    case 'queued':
      return { label: 'Queued', tone: 'info', percent, metaText: percent !== null ? `${percent}%` : 'Queued', detail: null };
    case 'error':
      return {
        label: 'Download failed',
        tone: 'error',
        percent: null,
        metaText: download.statusMessage ?? 'Download failed',
        detail: download.statusMessage,
      };
    case 'complete':
    case 'cancelled':
      return null;
  }
}
