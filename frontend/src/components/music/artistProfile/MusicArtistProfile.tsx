import { useCallback, useMemo, useState } from "react";
import { Disc3, Loader2, Plus, User } from "lucide-react";
import type {
  CreateMusicRequest,
  MusicArtistProfile as MusicArtistProfileData,
  MusicProfileAlbum,
  MusicProfileTrack,
} from "@homelobby/shared";
import { ApiError } from "../../../services";
import { useToast } from "../../ui";
import { ProfileAlbumCard } from "./ProfileAlbumCard";
import { ProfileStatusBadge } from "./ProfileStatusBadge";
import { ProfileTrackRow } from "./ProfileTrackRow";
import {
  albumRequestBody,
  effectiveStatus,
  missingReleases,
  trackRequestBody,
} from "./profileStatus";

export interface MusicArtistProfileProps {
  readonly profile: MusicArtistProfileData;
  readonly onOpenAlbum: (albumId: string) => void;
  /** Sends one request; resolves true when it went through. */
  readonly onRequestCustom: (
    input: CreateMusicRequest,
    key: string,
  ) => Promise<boolean>;
  /** Called after requests went through so the profile picks up new statuses. */
  readonly onChanged: () => Promise<void>;
}

type GroupKey = "albums" | "singlesEps" | "compilations";

const GROUPS: ReadonlyArray<{
  readonly key: GroupKey;
  readonly title: string;
}> = [
  { key: "albums", title: "Albums" },
  { key: "singlesEps", title: "Singles & EPs" },
  { key: "compilations", title: "Compilations" },
];

function SectionHeading({
  title,
  count,
}: {
  readonly title: string;
  readonly count: number;
}): JSX.Element {
  return (
    <h4 className="mb-2 flex items-baseline gap-2 text-xs font-semibold uppercase tracking-wider text-amber">
      {title}
      <span className="font-mono text-ink-muted">{count}</span>
    </h4>
  );
}

/** TrackSeerr's artist profile: hero, top tracks and a discography grouped by release type. */
export function MusicArtistProfile({
  profile,
  onOpenAlbum,
  onRequestCustom,
  onChanged,
}: MusicArtistProfileProps): JSX.Element {
  const toast = useToast();
  const { artist, topTracks, discography } = profile;
  const [optimistic, setOptimistic] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState<boolean>(false);

  const markRequested = useCallback((ids: readonly string[]): void => {
    setOptimistic((prev) => {
      const next = new Map(prev);
      for (const id of ids) next.set(id, "requested");
      return next;
    });
  }, []);

  const requestOne = useCallback(
    async (id: string, body: CreateMusicRequest): Promise<boolean> => {
      setBusyIds((prev) => new Set(prev).add(id));
      try {
        const ok = await onRequestCustom(body, `profile:${id}`);
        if (ok) markRequested([id]);
        return ok;
      } catch (err: unknown) {
        if (err instanceof ApiError && err.code === "already_requested") {
          markRequested([id]);
        }
        toast.error(
          err instanceof Error
            ? err.message
            : "Unable to submit music request.",
        );
        return false;
      } finally {
        setBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    },
    [onRequestCustom, markRequested, toast],
  );

  const handleRequestTrack = useCallback(
    (track: MusicProfileTrack): void => {
      void requestOne(
        track.id,
        trackRequestBody(track, artist.name, artist.imageUrl),
      ).then((ok) => (ok ? onChanged() : undefined));
    },
    [requestOne, artist.name, artist.imageUrl, onChanged],
  );

  const handleRequestAlbum = useCallback(
    (album: MusicProfileAlbum): void => {
      void requestOne(album.id, albumRequestBody(album, artist.name)).then(
        (ok) => (ok ? onChanged() : undefined),
      );
    },
    [requestOne, artist.name, onChanged],
  );

  const missing = useMemo(
    () =>
      missingReleases(
        [...discography.albums, ...discography.singlesEps],
        optimistic,
      ),
    [discography.albums, discography.singlesEps, optimistic],
  );

  const handleRequestMissing = useCallback(async (): Promise<void> => {
    setBulkBusy(true);
    try {
      const sent: string[] = [];
      for (const album of missing) {
        try {
          const ok = await onRequestCustom(
            albumRequestBody(album, artist.name),
            `profile:${album.id}`,
          );
          if (ok) sent.push(album.id);
        } catch (err: unknown) {
          if (err instanceof ApiError && err.code === "already_requested") {
            sent.push(album.id);
          }
          toast.error(
            err instanceof Error
              ? err.message
              : "Unable to submit music request.",
          );
        }
      }
      if (sent.length > 0) {
        markRequested(sent);
        await onChanged();
      }
    } finally {
      setBulkBusy(false);
    }
  }, [missing, onRequestCustom, artist.name, markRequested, onChanged, toast]);

  const statusOf = (
    s: string,
    id: string,
    requestId: string | null,
    requestStatus: string | null,
  ): string => effectiveStatus(s, id, optimistic, requestId, requestStatus);

  const hasAnything =
    topTracks.length > 0 ||
    discography.libraryOnly.length > 0 ||
    GROUPS.some(({ key }) => discography[key].length > 0);

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 rounded-card border border-line bg-card p-3 sm:gap-4">
        <div className="flex shrink-0 flex-col items-center gap-1">
        <div className="relative flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-card border-2 border-amber/70 bg-elevated sm:h-32 sm:w-32">
          {artist.imageUrl ? (
            <img
              src={artist.imageUrl}
              alt={artist.name}
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            <User className="h-10 w-10 text-ink-muted" aria-hidden="true" />
          )}
        </div>
          {artist.imageCredit && (
            <span className="max-w-24 text-center text-micro leading-tight text-ink-muted sm:max-w-32">
              {artist.imageCredit}
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="min-w-0">
            <span className="text-micro font-semibold uppercase tracking-widest text-amber">
              Artist
            </span>
            <h3 className="line-clamp-2 break-words text-lg font-black leading-tight text-ink sm:text-2xl">
              {artist.name}
            </h3>
          </div>
          {missing.length > 0 && (
            <div>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => {
                  void handleRequestMissing();
                }}
                className="tape-deck-btn h-8 px-3 text-micro text-amber"
              >
                {bulkBusy ? (
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Request {missing.length} missing</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {topTracks.length > 0 && (
        <section aria-label="Top tracks">
          <SectionHeading title="Top tracks" count={topTracks.length} />
          <ul className="divide-y divide-line-subtle overflow-hidden rounded-card border border-line bg-card">
            {topTracks.map((track, idx) => (
              <ProfileTrackRow
                key={track.id}
                index={idx}
                track={track}
                status={statusOf(
                  track.status,
                  track.id,
                  track.requestId,
                  track.requestStatus,
                )}
                busy={busyIds.has(track.id)}
                onRequest={handleRequestTrack}
              />
            ))}
          </ul>
        </section>
      )}

      {GROUPS.map(({ key, title }) => {
        const albums = discography[key];
        if (albums.length === 0) return null;
        return (
          <section key={key} aria-label={title}>
            <SectionHeading title={title} count={albums.length} />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {albums.map((album) => (
                <ProfileAlbumCard
                  key={album.id}
                  album={album}
                  status={statusOf(
                    album.status,
                    album.id,
                    album.requestId,
                    album.requestStatus,
                  )}
                  busy={busyIds.has(album.id)}
                  onOpen={(a) => onOpenAlbum(a.id)}
                  onRequest={handleRequestAlbum}
                />
              ))}
            </div>
          </section>
        );
      })}

      {discography.libraryOnly.length > 0 && (
        <section aria-label="Also in library">
          <SectionHeading
            title="Also in library"
            count={discography.libraryOnly.length}
          />
          <ul className="divide-y divide-line-subtle overflow-hidden rounded-card border border-line bg-card">
            {discography.libraryOnly.map((item, idx) => (
              <li
                key={`${item.title}-${idx}`}
                className="flex items-center gap-3 px-3 py-2"
              >
                <Disc3
                  className="h-4 w-4 shrink-0 text-ink-muted"
                  aria-hidden="true"
                />
                <span
                  className="min-w-0 flex-1 truncate text-xs text-ink"
                  title={item.title}
                >
                  {item.title}
                </span>
                {item.year !== null && (
                  <span className="shrink-0 font-mono text-micro text-ink-muted">
                    {item.year}
                  </span>
                )}
                <ProfileStatusBadge
                  status={item.status}
                  have={item.haveTracks}
                  total={item.totalTracks}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {!hasAnything && (
        <p className="py-6 text-center text-xs text-ink-muted">
          No releases found for this artist.
        </p>
      )}
    </div>
  );
}
