import type { AudiobookItem, BookDiscoverItem, BookItem } from '@homelobby/shared';

export interface TitleSeries {
  readonly name: string;
  readonly position: number | null;
}

export interface TitleSeriesSources {
  /** Series the opening page was showing (name only). */
  readonly seriesTitle: string | null;
  readonly catalogue: BookDiscoverItem | null;
  readonly ebook: BookItem | null;
  readonly audiobook: AudiobookItem | null;
}

function toSeries(
  name: string | null | undefined,
  position: number | null | undefined,
): TitleSeries | null {
  const trimmed = name?.trim() ?? '';
  return trimmed.length > 0 ? { name: trimmed, position: position ?? null } : null;
}

/** Audiobook sources fold the position into the name ("Name #2"). */
function audiobookSeries(raw: string | null | undefined): TitleSeries | null {
  const numbered = /^(.*?)\s+#(\d+(?:\.\d+)?)$/.exec(raw?.trim() ?? '');
  return numbered ? toSeries(numbered[1], Number(numbered[2])) : toSeries(raw, null);
}

/**
 * The window's one series answer: opener, then catalogue, then ebook copy, then audiobook copy.
 * A source without a position borrows it from a later source naming the same series.
 */
export function resolveTitleSeries(sources: TitleSeriesSources): TitleSeries | null {
  const { seriesTitle, catalogue, ebook, audiobook } = sources;
  const found = [
    toSeries(seriesTitle, null),
    toSeries(catalogue?.seriesName, catalogue?.seriesPosition),
    toSeries(ebook?.seriesName, ebook?.seriesPosition),
    audiobookSeries(audiobook?.seriesName),
  ].filter((series): series is TitleSeries => series !== null);
  const first = found[0];
  if (first === undefined) return null;
  const name = first.name.toLowerCase();
  const numbered = found.find((s) => s.position !== null && s.name.toLowerCase() === name);
  return { name: first.name, position: numbered?.position ?? null };
}
