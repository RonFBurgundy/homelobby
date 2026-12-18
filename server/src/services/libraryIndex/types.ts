export interface LibraryTitle {
  readonly externalId: string;
  readonly title: string;
  readonly authors: ReadonlyArray<string>;
}

/**
 * A library whose whole catalogue can be enumerated, so "which formats of this title exist" can be
 * answered from the index. New libraries (comics, ...) plug in by implementing this and registering.
 */
export interface LibraryTitleSource {
  /** Slug, e.g. `calibre-web`. */
  readonly id: string;
  /** Format label shown to callers, e.g. `ebook`, `audiobook`, `comic`. */
  readonly format: string;
  isConfigured(): boolean;
  /** Streams every title; must throw if the library cannot be read completely. */
  listAllTitles(): AsyncIterable<LibraryTitle>;
}

export interface LibraryTitleSourceRegistry {
  register(source: LibraryTitleSource): void;
  list(): readonly LibraryTitleSource[];
  forFormat(format: string): readonly LibraryTitleSource[];
}
