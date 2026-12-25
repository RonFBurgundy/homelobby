import type { MusicProfileTrack } from "@homelobby/shared";
import { ProfileRequestButton } from "./ProfileRequestButton";
import { formatTrackDuration } from "./profileStatus";

export interface ProfileTrackRowProps {
  readonly index: number;
  readonly track: MusicProfileTrack;
  /** Status after folding in this session's requests. */
  readonly status: string;
  readonly busy: boolean;
  readonly onRequest: (track: MusicProfileTrack) => void;
}

/** One top track: index, title/album, duration and the request key. */
export function ProfileTrackRow({
  index,
  track,
  status,
  busy,
  onRequest,
}: ProfileTrackRowProps): JSX.Element {
  const duration = formatTrackDuration(track.durationSeconds);
  return (
    <li className="flex items-center gap-2 px-2 py-2 transition-colors hover:bg-elevated sm:gap-3 sm:px-3">
      <span className="w-5 shrink-0 text-center font-mono text-micro text-ink-muted">
        {index + 1}
      </span>
      <div className="min-w-0 flex-1">
        <p
          className="truncate text-xs font-medium text-white"
          title={track.title}
        >
          {track.title}
        </p>
        {track.album && (
          <p className="truncate font-mono text-micro text-ink-muted">
            {track.album}
          </p>
        )}
      </div>
      {duration && (
        <span className="hidden shrink-0 font-mono text-micro text-ink-muted sm:inline">
          {duration}
        </span>
      )}
      <ProfileRequestButton
        status={status}
        requestStatus={track.requestStatus}
        busy={busy}
        ariaLabel={`Request track ${track.title}`}
        onRequest={() => onRequest(track)}
      />
    </li>
  );
}
