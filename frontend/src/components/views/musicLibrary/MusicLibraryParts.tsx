import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Disc3, Loader2, Mic2 } from 'lucide-react';
import type { MusicLibraryAlbum, MusicLibraryArtist, MusicLibraryTrack } from '@homelobby/shared';
import {
  RowActions,
  TitleToolRow,
  musicLibraryAlbumActionTarget,
  musicLibraryArtistActionTarget,
  musicLibraryTrackActionTarget,
} from '../../../actions';
import { musicLibraryArtistFromAlbum } from '../../../detail';
import { favoriteArtistsStore } from '../../music/favoriteArtistsStore';
import { ArtCard, ListRow, Modal, StatusChip, StatusLed } from '../../ui';
import { albumFacts, formatTrackDuration, trackNumberLabel } from './musicLibraryFormat';

export interface MusicLibraryAlbumCardProps {
  readonly album: MusicLibraryAlbum;
  readonly onOpen: (album: MusicLibraryAlbum) => void;
  readonly onOpenArtist?: (artist: MusicLibraryArtist) => void;
  /** When true, displays an 'In library' LED (used in unified search). */
  readonly inLibrary?: boolean;
}

export function MusicLibraryAlbumCard({
  album,
  onOpen,
  inLibrary = false,
}: MusicLibraryAlbumCardProps): JSX.Element {
  return (
    <ArtCard
      aspect="square"
      imageUrl={album.coverUrl}
      imageAlt={`Cover for ${album.title}`}
      placeholderIcon={<Disc3 className="h-9 w-9 text-amber/50" aria-hidden="true" />}
      title={album.title}
      subtitle={album.artist ?? 'Unknown artist'}
      tag={<StatusChip tone="neutral" label="ALBUM" />}
      status={inLibrary ? <StatusLed state="available" label="In library" /> : undefined}
      meta={<p className="font-mono text-amber">{albumFacts(album).slice(0, 2).join(' · ')}</p>}
      onOpen={() => onOpen(album)}
      openLabel={`View album ${album.title}`}
    />
  );
}

export interface MusicLibraryArtistCardProps {
  readonly artist: MusicLibraryArtist;
  readonly onOpen: (artist: MusicLibraryArtist) => void;
  /** When true, displays an 'In library' LED (used in unified search). */
  readonly inLibrary?: boolean;
}

export function MusicLibraryArtistCard({
  artist,
  onOpen,
  inLibrary = false,
}: MusicLibraryArtistCardProps): JSX.Element {
  return (
    <ArtCard
      aspect="square"
      imageUrl={artist.coverUrl}
      imageAlt={`Photo of ${artist.name}`}
      placeholderIcon={<Mic2 className="h-9 w-9 text-amber/50" aria-hidden="true" />}
      title={artist.name}
      subtitle={`${artist.albumCount} ${artist.albumCount === 1 ? 'album' : 'albums'}`}
      tag={<StatusChip tone="neutral" label="ARTIST" />}
      status={inLibrary ? <StatusLed state="available" label="In library" /> : undefined}
      onOpen={() => onOpen(artist)}
      openLabel={`View artist ${artist.name}`}
    />
  );
}

export interface MusicLibraryGridProps<T> {
  readonly items: readonly T[];
  readonly gridClass: string;
  readonly keyOf: (item: T) => string;
  readonly render: (item: T) => ReactNode;
}

export function MusicLibraryGrid<T>({
  items,
  gridClass,
  keyOf,
  render,
}: MusicLibraryGridProps<T>): JSX.Element {
  return (
    <div className={gridClass}>
      {items.map((item) => (
        <div key={keyOf(item)} className="min-w-0">
          {render(item)}
        </div>
      ))}
    </div>
  );
}

export interface MusicLibraryModalProps {
  readonly title: string;
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** Shared dialog shell for album and artist details; Escape, backdrop click and Back all close it. */
export function MusicLibraryModal({
  title,
  closeLabel,
  onClose,
  children,
}: MusicLibraryModalProps): JSX.Element {
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={title}
      closeLabel={closeLabel}
    >
      {children}
    </Modal>
  );
}

function ErrorNote({ message }: { readonly message: string }): JSX.Element {
  return (
    <div
      role="alert"
      className="mb-3 rounded-ctl border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
    >
      {message}
    </div>
  );
}

function LoadingNote({ label }: { readonly label: string }): JSX.Element {
  return (
    <p className="mt-3 flex items-center gap-2 text-xs text-ink-muted" role="status">
      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      {label}
    </p>
  );
}

function CoverBox({
  url,
  alt,
  fallback,
}: {
  readonly url: string | null;
  readonly alt: string;
  readonly fallback: ReactNode;
}): JSX.Element {
  return (
    <div className="mx-auto aspect-square w-32 shrink-0 overflow-hidden rounded-card border border-line bg-card sm:mx-0">
      {url ? (
        <img
          src={url}
          alt={alt}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-amber/60">
          {fallback}
        </div>
      )}
    </div>
  );
}

export interface MusicLibraryTrackListProps {
  readonly tracks: readonly MusicLibraryTrack[];
  readonly album?: MusicLibraryAlbum;
  readonly csrfToken?: string | null;
  /** Track to highlight and scroll into view, e.g. the one an issue was reported on. */
  readonly focusTrackId?: string;
}

/** Track rows are text only: this app lists the library, it does not stream it. */
export function MusicLibraryTrackList({
  tracks,
  album,
  csrfToken,
  focusTrackId,
}: MusicLibraryTrackListProps): JSX.Element {
  const multiDisc = new Set(tracks.map((t) => t.discNumber)).size > 1;
  const focusedRef = useRef<HTMLLIElement | null>(null);
  const scrolledRef = useRef<boolean>(false);
  const hasFocused = focusTrackId !== undefined && tracks.some((t) => t.id === focusTrackId);
  useEffect(() => {
    if (!hasFocused || scrolledRef.current) return;
    const el = focusedRef.current;
    if (el === null) return;
    scrolledRef.current = true;
    el.scrollIntoView({ block: 'center' });
  }, [hasFocused]);
  return (
    <ul className="space-y-2" aria-label="Tracks">
      {tracks.map((track) => {
        const number = trackNumberLabel(track, multiDisc);
        const length = formatTrackDuration(track.durationSeconds);
        const focused = hasFocused && track.id === focusTrackId;
        const tag = number ? <StatusChip tone="neutral" label={number} /> : undefined;
        return (
          <li
            key={track.id}
            ref={focused ? focusedRef : undefined}
            {...(focused ? { 'aria-current': 'true' as const } : {})}
            className={focused ? 'rounded-card ring-1 ring-amber bg-amber/10' : undefined}
          >
            <ListRow
              as="div"
              title={track.title}
              subtitle={track.artist ?? undefined}
              tag={
                focused ? (
                  <span className="flex items-center gap-1">
                    <StatusChip tone="attention" label="Reported" />
                    {tag}
                  </span>
                ) : (
                  tag
                )
              }
              meta={
                length ? (
                  <span className="font-mono text-micro text-ink-muted">{length}</span>
                ) : undefined
              }
              tools={
                <RowActions
                  target={musicLibraryTrackActionTarget(track, album)}
                  csrfToken={csrfToken}
                />
              }
            />
          </li>
        );
      })}
    </ul>
  );
}

export interface MusicLibraryAlbumModalProps {
  readonly album: MusicLibraryAlbum;
  readonly tracks: readonly MusicLibraryTrack[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly csrfToken?: string | null;
  /** Track to highlight once tracks load (the one an issue was reported on). */
  readonly focusTrackId?: string;
  readonly onOpenArtist?: (artist: MusicLibraryArtist) => void;
  readonly onClose: () => void;
}

export function MusicLibraryAlbumModal({
  album,
  tracks,
  loading,
  error,
  csrfToken = null,
  focusTrackId,
  onOpenArtist,
  onClose,
}: MusicLibraryAlbumModalProps): JSX.Element {
  const artistSeed = musicLibraryArtistFromAlbum(album);
  const actionTarget = musicLibraryAlbumActionTarget(
    album,
    onOpenArtist ? { onOpenArtist } : undefined,
  );
  return (
    <MusicLibraryModal
      title={album.title}
      closeLabel="Close album details"
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 sm:flex-row">
        <CoverBox
          url={album.coverUrl}
          alt={`Cover for ${album.title}`}
          fallback={<Disc3 className="h-10 w-10" aria-hidden="true" />}
        />
        <div className="min-w-0 flex-1 space-y-2">
          {album.artist ? (
            artistSeed && onOpenArtist ? (
              <p className="text-xs text-amber">
                <button
                  type="button"
                  onClick={() => onOpenArtist(artistSeed)}
                  aria-label={`View artist ${album.artist}`}
                  className="text-left text-xs text-amber underline decoration-amber/40 underline-offset-2 transition-colors hover:decoration-amber focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
                >
                  {album.artist}
                </button>
              </p>
            ) : (
              <p className="text-xs text-amber">{album.artist}</p>
            )
          ) : null}
          {album.genres.length > 0 ? (
            <p className="text-xs text-ink-muted">{album.genres.join(', ')}</p>
          ) : null}
          <p className="font-mono text-micro uppercase tracking-wider text-ink-muted">
            {albumFacts(album).join(' · ')}
          </p>
          <p className="text-xs text-ink-secondary">
            Open this album in your music app to listen.
          </p>
          <TitleToolRow target={actionTarget} csrfToken={csrfToken} className="pt-1" />
        </div>
      </div>
      <div className="mt-5">
        {error ? <ErrorNote message={error} /> : null}
        {tracks.length > 0 ? (
          <MusicLibraryTrackList
            tracks={tracks}
            album={album}
            csrfToken={csrfToken}
            {...(focusTrackId !== undefined ? { focusTrackId } : {})}
          />
        ) : null}
        {!loading && !error && tracks.length === 0 ? (
          <p className="text-xs text-ink-muted">No tracks listed.</p>
        ) : null}
        {loading ? <LoadingNote label="Loading tracks…" /> : null}
      </div>
    </MusicLibraryModal>
  );
}

export interface MusicLibraryArtistModalProps {
  readonly artist: MusicLibraryArtist;
  readonly albums: readonly MusicLibraryAlbum[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly csrfToken?: string | null;
  readonly onOpenAlbum: (album: MusicLibraryAlbum) => void;
  readonly onClose: () => void;
}

export function MusicLibraryArtistModal({
  artist,
  albums,
  loading,
  error,
  csrfToken = null,
  onOpenAlbum,
  onClose,
}: MusicLibraryArtistModalProps): JSX.Element {
  useSyncExternalStore(
    favoriteArtistsStore.subscribe,
    favoriteArtistsStore.getSnapshot,
    favoriteArtistsStore.getSnapshot,
  );
  const actionTarget = musicLibraryArtistActionTarget(artist);
  return (
    <MusicLibraryModal
      title={artist.name}
      closeLabel="Close artist details"
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 sm:flex-row">
        <CoverBox
          url={artist.coverUrl}
          alt={`Photo of ${artist.name}`}
          fallback={<Mic2 className="h-10 w-10" aria-hidden="true" />}
        />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-mono text-micro uppercase tracking-wider text-ink-muted">
            {artist.albumCount} {artist.albumCount === 1 ? 'album' : 'albums'}
          </p>
          <TitleToolRow target={actionTarget} csrfToken={csrfToken} className="pt-1" />
        </div>
      </div>
      <div className="mt-5">
        {error ? <ErrorNote message={error} /> : null}
        {albums.length > 0 ? (
          <ul className="space-y-2" aria-label="Albums">
            {albums.map((album) => (
              <ListRow
                key={album.id}
                title={album.title}
                subtitle={albumFacts(album).join(' · ')}
                tools={
                  <button
                    type="button"
                    onClick={() => onOpenAlbum(album)}
                    aria-label={`View album ${album.title}`}
                    className="tape-deck-btn inline-flex h-8 items-center px-3 text-xs text-amber"
                  >
                    Tracks
                  </button>
                }
              />
            ))}
          </ul>
        ) : null}
        {!loading && !error && albums.length === 0 ? (
          <p className="text-xs text-ink-muted">No albums listed.</p>
        ) : null}
        {loading ? <LoadingNote label="Loading albums…" /> : null}
      </div>
    </MusicLibraryModal>
  );
}
