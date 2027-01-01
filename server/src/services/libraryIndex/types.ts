export interface LibraryTitle {
  readonly externalId: string;
  readonly title: string;
  readonly authors: ReadonlyArray<string>;
  readonly genres?: ReadonlyArray<string>;
  readonly coverUrl?: string | null;
  readonly seriesName?: string | null;
  readonly seriesPosition?: number | null;
  /**
   * External identifiers by scheme (e.g. `musicbrainz`). A lookup that carries the same id matches
   * this title even when the spelling of its title or artist differs.
   */
  readonly refs?: Readonly<Record<string, string>>;
  /**
   * The source's full item payload, stored as JSON so fetch-by-id is a database read. Optional:
   * sources that can fetch by id cheaply may omit it. Consumers re-validate it on read.
   */
  readonly record?: unknown;
}

/**
 * A library whose whole catalogue can be enumerated, so cross-format title lookups and
 * genre/cover browsing can be answered from the index. New libraries (comics, ...) plug in by
 * implementing this and registering.
 */
export interface LibraryTitleSource {
  /** Slug, e.g. `calibre-web`. */
  readonly id: string;
  /** Format label shown to callers, e.g. `ebook`, `audiobook`, `comic`. */
  readonly format: string;
  /** Features that gate browsing this library; defaults to the feature of its format. */
  readonly featureIds?: readonly string[];
  isConfigured(): boolean;
  /** Streams every title; must throw if the library cannot be read completely. */
  listAllTitles(): AsyncIterable<LibraryTitle>;
}

export interface LibraryTitleSourceRegistry {
  register(source: LibraryTitleSource): void;
  list(): readonly LibraryTitleSource[];
  forFormat(format: string): readonly LibraryTitleSource[];
  /** Features gating a format, or undefined when unknown (such a format is shown to nobody). */
  featureIdsFor(format: string): readonly string[] | undefined;
}
