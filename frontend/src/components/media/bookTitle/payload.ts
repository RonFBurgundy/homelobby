import type {
  AudiobookItem,
  BookDiscoverItem,
  BookItem,
  BookRequestKind,
  CreateBookRequest,
} from '@homelobby/shared';

function parsePublishYear(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /\b(1[0-9]{3}|2[0-9]{3})\b/.exec(value);
  if (match?.[1]) return Number.parseInt(match[1], 10);
  const numeric = Number.parseInt(value.trim(), 10);
  return Number.isFinite(numeric) && numeric >= 1000 && numeric <= 9999 ? numeric : null;
}

export interface BookRequestSeed {
  readonly catalogue: BookDiscoverItem | null;
  readonly ebook: BookItem | null;
  readonly audiobook: AudiobookItem | null;
  readonly seriesTitle: string | null;
  readonly note: string;
}

/** The request for one format, carrying whatever the window's seed knows about the title. */
export function buildBookRequest(kind: BookRequestKind, seed: BookRequestSeed): CreateBookRequest {
  const { catalogue, ebook, audiobook } = seed;
  if (catalogue) {
    return {
      kind,
      externalId: catalogue.id,
      title: catalogue.title,
      authors: catalogue.authors,
      publishYear: catalogue.year,
      isbn: catalogue.isbn,
      coverUrl: catalogue.coverUrl,
      provider: catalogue.provider,
      seriesName: catalogue.seriesName,
      seriesPosition: catalogue.seriesPosition,
      sourceUrl: null,
      note: seed.note.trim(),
    };
  }
  return {
    kind,
    externalId: null,
    title: ebook?.title ?? audiobook?.title ?? '',
    authors: [...(ebook?.authors ?? audiobook?.authors ?? [])],
    publishYear: parsePublishYear(ebook ? ebook.published : audiobook?.publishedYear),
    isbn: null,
    coverUrl: null,
    provider: null,
    seriesName: ebook ? seed.seriesTitle : (audiobook?.seriesName ?? null),
    seriesPosition: ebook?.seriesPosition ?? null,
    sourceUrl: null,
    note: '',
  };
}
