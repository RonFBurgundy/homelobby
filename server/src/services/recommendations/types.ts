import type { AuthUser, SeerrMediaItem } from '@homelobby/shared';
import type { FeatureScoped } from '../features/visibility.js';

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface RecommendationLogger {
  warn(obj: object, msg: string): void;
}

/** What a movie or show is called across sources: its TMDb id plus the kind. */
export interface TitleRef {
  readonly mediaType: 'movie' | 'tv';
  readonly tmdbId: number;
}

/** One title the user watched. */
export interface WatchedTitle extends TitleRef {
  readonly title: string;
  /** ISO timestamp of the latest play. */
  readonly watchedAt: string;
}

/**
 * Where "what the user watched" comes from. `recentTitles` returns only that user's own history,
 * newest first, at most `limit` distinct titles; a user the upstream cannot map yields `[]`.
 */
export interface TasteSource extends FeatureScoped {
  /** Slug, unique across the registry. */
  readonly id: string;
  isConfigured(): boolean;
  recentTitles(user: AuthUser, limit: number): Promise<WatchedTitle[]>;
}

/** A suggested title: the card the UI renders, plus the popularity used to break ranking ties. */
export interface RecommendationCandidate {
  readonly item: SeerrMediaItem;
  readonly popularity: number;
}

/** Where "titles similar to this one" comes from. */
export interface CandidateSource extends FeatureScoped {
  /** Slug, unique across the registry. */
  readonly id: string;
  isConfigured(): boolean;
  candidatesFor(user: AuthUser, seed: WatchedTitle): Promise<RecommendationCandidate[]>;
}

export interface TasteSourceRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: TasteSource): void;
  list(): readonly TasteSource[];
}

export interface CandidateSourceRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(source: CandidateSource): void;
  list(): readonly CandidateSource[];
}
