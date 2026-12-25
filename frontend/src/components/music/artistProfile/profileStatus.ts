import type {
  CreateMusicRequest,
  MusicProfileAlbum,
  MusicProfileTrack,
} from "@homelobby/shared";
import type { StatusTone } from "../../ui";

/** Server statuses meaning the release is already (at least partly) in the library. */
export function isOwnedStatus(status: string): boolean {
  return (
    status === "in_library" ||
    status === "available" ||
    status === "cutoff_unmet"
  );
}

export function isPendingStatus(status: string): boolean {
  return status === "requested" || status === "pending";
}

function isActiveStatus(status: string): boolean {
  return (
    status === "requested" ||
    status === "pending" ||
    status === "processing" ||
    status === "monitored" ||
    status === "collecting"
  );
}

const DEAD_REQUEST_STATUSES: ReadonlySet<string> = new Set([
  "rejected",
  "declined",
  "cancelled",
  "canceled",
  "denied",
  "deleted",
]);

/** True while the request is live, or its state is unknown (a request id with no status counts as live). */
export function isLiveRequest(
  requestId: string | null,
  requestStatus: string | null,
): boolean {
  if (!requestId) return false;
  return !(
    requestStatus !== null &&
    DEAD_REQUEST_STATUSES.has(requestStatus.toLowerCase())
  );
}

/** What the request button may do for an item. Only `requestable` offers a new request. */
export type RequestState =
  | "requestable"
  | "requested"
  | "processing"
  | "monitored"
  | "owned"
  | "collecting";

export type ProfileStatus = string;

/**
 * Status to display. Owned, monitored and collecting server statuses win. Otherwise a live request makes the item
 * `requested` (or `processing` once approved), a rejected one leaves it requestable; without a request, other active
 * server statuses win, then this session's optimistic status, else the server status.
 */
export function effectiveStatus(
  status: string,
  id: string,
  optimistic: ReadonlyMap<string, string>,
  requestId: string | null,
  requestStatus: string | null,
): ProfileStatus {
  if (
    isOwnedStatus(status) ||
    status === "monitored" ||
    status === "collecting"
  )
    return status;
  const reqLower = requestStatus?.toLowerCase();
  if (isLiveRequest(requestId, requestStatus)) {
    return status === "processing" ||
      reqLower === "processing" ||
      reqLower === "approved"
      ? "processing"
      : "requested";
  }
  if (isActiveStatus(status)) return status;
  return optimistic.get(id) ?? status;
}

export function requestStateOf(status: string): RequestState {
  if (isOwnedStatus(status)) return "owned";
  if (status === "collecting") return "collecting";
  if (status === "processing") return "processing";
  if (isPendingStatus(status)) return "requested";
  if (status === "monitored") return "monitored";
  return "requestable";
}

export interface ProfileBadge {
  readonly tone: StatusTone;
  readonly label: string;
}

/** Chip for a resolved status; null when there is nothing to say (`none`, rejected requests aside). */
export function badgeFor(
  status: string,
  requestStatus: string | null,
  have: number | null,
  total: number | null,
): ProfileBadge | null {
  if (isOwnedStatus(status)) return { tone: "success", label: "In Library" };
  if (status === "partial") {
    const counts = have !== null && total !== null ? ` ${have}/${total}` : "";
    return { tone: "attention", label: `Partial${counts}` };
  }
  if (status === "collecting")
    return { tone: "neutral", label: "Getting it myself" };
  if (status === "monitored") return { tone: "info", label: "Requested" };
  if (isPendingStatus(status)) {
    return {
      tone: "info",
      label:
        status === "pending" || requestStatus?.toLowerCase() === "pending"
          ? "Pending approval"
          : "Requested",
    };
  }
  if (status === "processing") return { tone: "info", label: "Processing" };
  if (status === "rejected") return { tone: "error", label: "Rejected" };
  return null;
}

/** Albums and singles/EPs nobody owns or has asked for yet: what "Request missing" sends. */
export function missingReleases(
  releases: readonly MusicProfileAlbum[],
  optimistic: ReadonlyMap<string, string>,
): MusicProfileAlbum[] {
  return releases.filter(
    (a) =>
      requestStateOf(
        effectiveStatus(
          a.status,
          a.id,
          optimistic,
          a.requestId,
          a.requestStatus,
        ),
      ) === "requestable",
  );
}

export function releaseYear(date: string | null): string | null {
  const match = date ? /^(\d{4})/.exec(date) : null;
  return match?.[1] ?? null;
}

export function formatTrackDuration(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return "";
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const MAX_COVER_URL_LENGTH = 500;

function boundedCover(url: string | null): string | null {
  return url !== null && url.length <= MAX_COVER_URL_LENGTH ? url : null;
}

export function albumRequestBody(
  album: MusicProfileAlbum,
  artistName: string,
): CreateMusicRequest {
  return {
    itemType: "album",
    title: album.title,
    artist: album.artist || artistName,
    album: album.title,
    coverUrl: boundedCover(album.coverUrl),
    releaseDate: album.releaseDate,
    foreignId: album.id,
  };
}

export function trackRequestBody(
  track: MusicProfileTrack,
  artistName: string,
  artistImage: string | null,
): CreateMusicRequest {
  return {
    itemType: "track",
    title: track.title || "Unknown track",
    artist: artistName,
    album: track.album,
    coverUrl: boundedCover(artistImage),
    releaseDate: null,
    foreignId: track.id,
  };
}
