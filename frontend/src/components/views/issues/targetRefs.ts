import type { IssueSummary } from '@homelobby/shared';
import type { DetailRef } from '../../../detail';
import {
  audiobookIdRef,
  bookIdRef,
  comicIdRef,
  musicLibraryAlbumIdRef,
  musicLibraryArtistIdRef,
  musicRef,
  podcastIdRef,
  requestItemIdRef,
  seerrRef,
} from '../../../detail';

type IssueTarget = NonNullable<IssueSummary['target']>;

/** Teaches the Issues page which title window an issue's target opens, per issue provider. */
export interface IssueTargetRefResolver {
  readonly providerId: string;
  toDetailRef(target: IssueTarget): DetailRef | null;
}

export interface IssueTargetRefRegistry {
  /** Throws on a duplicate provider id. */
  register(resolver: IssueTargetRefResolver): () => void;
  resolve(issue: Pick<IssueSummary, 'provider' | 'target'>): DetailRef | null;
}

export function createIssueTargetRefRegistry(): IssueTargetRefRegistry {
  const resolvers = new Map<string, IssueTargetRefResolver>();
  return {
    register(resolver) {
      if (resolvers.has(resolver.providerId)) {
        throw new Error(`Duplicate issue target ref resolver: ${resolver.providerId}`);
      }
      resolvers.set(resolver.providerId, resolver);
      return () => {
        if (resolvers.get(resolver.providerId) === resolver) {
          resolvers.delete(resolver.providerId);
        }
      };
    },
    resolve(issue) {
      if (issue.target === null) return null;
      const ref = resolvers.get(issue.provider)?.toDetailRef(issue.target) ?? null;
      if (ref === null) return null;
      const focusId = issue.target.focusId;
      return focusId !== undefined && focusId !== '' ? { ...ref, focusId } : ref;
    },
  };
}

function numericId(id: string): number | null {
  const value = Number(id);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function splitCompositeTargetId(id: string): readonly [string, string] | null {
  const colon = id.indexOf(':');
  if (colon <= 0 || colon === id.length - 1) return null;
  const sourceId = id.slice(0, colon);
  const itemId = id.slice(colon + 1);
  return sourceId !== '' && itemId !== '' ? [sourceId, itemId] : null;
}

function splitMusicLibraryTargetId(
  id: string,
):
  | {
      readonly kind: 'album';
      readonly sourceId: string;
      readonly albumId: string;
      readonly trackId?: string;
    }
  | { readonly kind: 'artist'; readonly sourceId: string; readonly artistId: string }
  | null {
  const parts = id.split(':');
  if (parts[0] === 'album' && parts.length === 3 && parts[1] !== '' && parts[2] !== '') {
    return { kind: 'album', sourceId: parts[1]!, albumId: parts[2]! };
  }
  if (parts[0] === 'artist' && parts.length === 3 && parts[1] !== '' && parts[2] !== '') {
    return { kind: 'artist', sourceId: parts[1]!, artistId: parts[2]! };
  }
  if (
    parts[0] === 'track' &&
    parts.length === 4 &&
    parts[1] !== '' &&
    parts[2] !== '' &&
    parts[3] !== ''
  ) {
    return { kind: 'album', sourceId: parts[1]!, albumId: parts[2]!, trackId: parts[3]! };
  }
  return null;
}

/** Providers whose issue targets are the same ids their title windows use. */
export const issueTargetRefs: IssueTargetRefRegistry = createIssueTargetRefRegistry();

issueTargetRefs.register({
  providerId: 'trackseerr',
  toDetailRef(target) {
    // TrackSeerr request items are keyed `music:<id>` by the trackseerr request source.
    if (target.kind === 'request' && target.id !== '') {
      return requestItemIdRef('trackseerr', `music:${target.id}`);
    }
    // No single-track window exists.
    if (target.kind === 'track') return null;
    return (target.kind === 'album' || target.kind === 'artist') && target.id !== ''
      ? musicRef(target.kind, target.id)
      : null;
  },
});

function toSeerrDetailRef(target: IssueTarget): DetailRef | null {
  const id = numericId(target.id);
  return id !== null && (target.kind === 'movie' || target.kind === 'tv')
    ? seerrRef(target.kind, id)
    : null;
}

// Ombi and Seerr issue list targets both carry the TMDB id, which the Seerr title window takes.
issueTargetRefs.register({
  providerId: 'ombi',
  toDetailRef: toSeerrDetailRef,
});

issueTargetRefs.register({
  providerId: 'plex',
  toDetailRef: toSeerrDetailRef,
});

issueTargetRefs.register({
  providerId: 'seerr',
  toDetailRef: toSeerrDetailRef,
});

issueTargetRefs.register({
  providerId: 'books',
  toDetailRef(target) {
    if (target.id === '' || target.id.startsWith('request:')) return null;
    if (target.kind === 'book') return /^\d+$/.test(target.id) ? bookIdRef(target.id) : null;
    if (target.kind === 'audiobook') return audiobookIdRef(target.id);
    if (target.kind === 'comic') {
      const parts = splitCompositeTargetId(target.id);
      return parts !== null ? comicIdRef(parts[0], parts[1]) : null;
    }
    if (target.kind === 'podcast') {
      const parts = splitCompositeTargetId(target.id);
      return parts !== null ? podcastIdRef(parts[0], parts[1]) : null;
    }
    if (target.kind === 'music_library_item') {
      const parsed = splitMusicLibraryTargetId(target.id);
      if (parsed === null) return null;
      return parsed.kind === 'album'
        ? musicLibraryAlbumIdRef(parsed.sourceId, parsed.albumId, parsed.trackId)
        : musicLibraryArtistIdRef(parsed.sourceId, parsed.artistId);
    }
    return null;
  },
});
