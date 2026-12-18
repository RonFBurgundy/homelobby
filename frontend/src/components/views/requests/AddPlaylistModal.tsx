import { useEffect, useId, useState, type FormEvent } from 'react';
import { ListMusic, Plus, X } from 'lucide-react';
import type { CreateMusicPlaylistRequest } from '@homelobby/shared';
import { useHistoryLayer } from '../../../hooks/useHistoryLayer';

export interface AddPlaylistModalProps {
  readonly open: boolean;
  readonly submitting: boolean;
  readonly onSubmit: (payload: CreateMusicPlaylistRequest) => Promise<boolean>;
  readonly onClose: () => void;
}

export function AddPlaylistModal({
  open,
  submitting,
  onSubmit,
  onClose,
}: AddPlaylistModalProps): JSX.Element | null {
  useHistoryLayer(open, onClose);
  const urlInputId = useId();
  const serviceSelectId = useId();
  const [urlOrId, setUrlOrId] = useState<string>('');
  const [service, setService] = useState<'' | 'spotify' | 'deezer' | 'youtube_music'>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmed = urlOrId.trim();
    if (!trimmed) {
      setError('Please enter a playlist URL or ID.');
      return;
    }
    setError(null);
    const payload: CreateMusicPlaylistRequest = service
      ? { urlOrId: trimmed, service }
      : { urlOrId: trimmed };
    const ok = await onSubmit(payload);
    if (ok) {
      setUrlOrId('');
      setService('');
      onClose();
    } else {
      setError('Unable to add playlist. Check the URL/ID and try again.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-playlist-modal-title"
        className="flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:h-auto sm:max-h-[90dvh] sm:max-w-lg sm:rounded-[4px]"
      >
        <div className="flex items-center justify-between border-b border-line-subtle px-4 py-3">
          <div className="flex items-center gap-2">
            <ListMusic className="h-4 w-4 text-amber" aria-hidden="true" />
            <h2
              id="add-playlist-modal-title"
              className="font-mono text-xs font-bold uppercase tracking-wider text-white"
            >
              Add Synced Playlist
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close add playlist modal"
            className="tape-deck-btn inline-flex h-8 w-8 items-center justify-center p-0 text-neutral-300"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="modal-body-scroll flex flex-1 flex-col justify-between gap-4 overflow-y-auto p-4"
        >
          <div className="space-y-4">
            <div>
              <label
                htmlFor={urlInputId}
                className="mb-1.5 block font-mono text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Playlist URL or ID
              </label>
              <input
                id={urlInputId}
                name="playlistUrlOrId"
                type="text"
                value={urlOrId}
                onChange={(e) => setUrlOrId(e.target.value)}
                placeholder="https://open.spotify.com/playlist/..."
                autoFocus
                className="h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-obsidian px-3 text-xs text-white placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
              />
              <p className="mt-1.5 text-micro text-[var(--text-muted)]">
                Paste a Spotify, Deezer, or YouTube Music playlist URL or raw playlist ID.
              </p>
            </div>

            <div>
              <label
                htmlFor={serviceSelectId}
                className="mb-1.5 block font-mono text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Music Service
              </label>
              <select
                id={serviceSelectId}
                name="playlistService"
                value={service}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'spotify' || val === 'deezer' || val === 'youtube_music') {
                    setService(val);
                  } else {
                    setService('');
                  }
                }}
                className="h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-obsidian px-2.5 text-xs text-white focus:border-amber focus:outline-none"
              >
                <option value="">Auto-detect</option>
                <option value="spotify">Spotify</option>
                <option value="deezer">Deezer</option>
                <option value="youtube_music">YouTube Music</option>
              </select>
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
              >
                {error}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-line-subtle pt-3">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="tape-deck-btn h-8 px-3 text-micro text-neutral-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-amber disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{submitting ? 'Adding...' : 'Add Playlist'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
