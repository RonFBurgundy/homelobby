import { Disc3 } from "lucide-react";
import type { MusicProfileAlbum } from "@homelobby/shared";
import { ProfileRequestButton } from "./ProfileRequestButton";
import { ProfileStatusBadge } from "./ProfileStatusBadge";
import { releaseYear } from "./profileStatus";

export interface ProfileAlbumCardProps {
  readonly album: MusicProfileAlbum;
  /** Status after folding in this session's requests. */
  readonly status: string;
  readonly busy: boolean;
  readonly onOpen: (album: MusicProfileAlbum) => void;
  readonly onRequest: (album: MusicProfileAlbum) => void;
}

/** One release: art, status chip, title, year / type and the request key. Tapping opens the album detail. */
export function ProfileAlbumCard({
  album,
  status,
  busy,
  onOpen,
  onRequest,
}: ProfileAlbumCardProps): JSX.Element {
  const meta = [releaseYear(album.releaseDate), album.recordType]
    .filter(Boolean)
    .join(" / ");
  return (
    <article className="flex flex-col overflow-hidden rounded-[4px] border border-line bg-card">
      <button
        type="button"
        onClick={() => onOpen(album)}
        aria-label={`View album ${album.title}`}
        className="group relative aspect-square w-full overflow-hidden border-b border-line-subtle bg-surface text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber"
      >
        {album.coverUrl ? (
          <img
            src={album.coverUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-elevated">
            <Disc3 className="h-8 w-8 text-amber/50" aria-hidden="true" />
          </div>
        )}
        <ProfileStatusBadge
          status={status}
          requestStatus={album.requestStatus}
          have={album.haveTracks}
          total={album.totalTracks}
          className="absolute left-1.5 top-1.5 backdrop-blur-sm"
        />
      </button>
      <div className="flex flex-1 flex-col justify-between gap-2 p-2">
        <div className="min-w-0">
          <h5
            className="truncate text-xs font-semibold text-white"
            title={album.title}
          >
            {album.title}
          </h5>
          {meta && (
            <p className="truncate font-mono text-micro text-ink-muted">
              {meta}
            </p>
          )}
        </div>
        <ProfileRequestButton
          status={status}
          requestStatus={album.requestStatus}
          busy={busy}
          className="w-full"
          onRequest={() => onRequest(album)}
        />
      </div>
    </article>
  );
}
