import { useState } from 'react';
import { CalendarPlus, ExternalLink, Loader2, Music, Star, User } from 'lucide-react';
import type { PersonHit, TrackseerrConcertShow } from '@homelobby/shared';
import { personRef, type DetailContext, type DetailRef } from '../../../detail';
import { safeHref } from '../../../lib';
import { searchPeople } from '../../../services/peopleApi';
import {
  saveTrackseerrConcert,
  showCalendarUrl,
  unsaveTrackseerrConcert,
} from '../../../services/trackseerrApi';
import { Modal, useToast } from '../../ui';
import { formatConcertDate, formatLocation } from './concertFormat';

export interface ConcertDetailModalProps {
  readonly show: TrackseerrConcertShow;
  readonly ctx: DetailContext;
  /** Runs after a save or unsave the server accepted. */
  readonly onSavedChange: () => void;
}

/** Start time when the source gives one with a clock part. */
function formatStartTime(show: TrackseerrConcertShow): string | null {
  if (!show.startsAt?.includes('T')) return null;
  const parsed = new Date(show.startsAt);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function artistTarget(hit: PersonHit): DetailRef {
  return hit.openRef
    ? { provider: hit.openRef.provider, kind: hit.openRef.kind, id: hit.openRef.id }
    : personRef(hit.sourceId, hit.id);
}

export function ConcertDetailModal({
  show,
  ctx,
  onSavedChange,
}: ConcertDetailModalProps): JSX.Element {
  const toast = useToast();
  const [saved, setSaved] = useState<boolean>(show.saved);
  const [saving, setSaving] = useState<boolean>(false);
  const [findingArtist, setFindingArtist] = useState<boolean>(false);
  const { csrfToken } = ctx;
  const artistName = show.artistName?.trim() ?? '';
  const ticketHref = safeHref(show.ticketUrl);
  const startTime = formatStartTime(show);

  const toggleSaved = async (): Promise<void> => {
    if (!csrfToken || saving) return;
    const next = !saved;
    setSaved(next);
    setSaving(true);
    try {
      if (next) {
        await saveTrackseerrConcert(show.id, csrfToken);
      } else {
        await unsaveTrackseerrConcert(show.id, csrfToken);
      }
      toast.success(next ? 'Show saved.' : 'Removed from saved shows.');
      onSavedChange();
    } catch (err: unknown) {
      setSaved(!next);
      toast.error(err instanceof Error ? err.message : 'Failed to update saved concert');
    } finally {
      setSaving(false);
    }
  };

  const openArtist = async (): Promise<void> => {
    setFindingArtist(true);
    try {
      const { people } = await searchPeople(artistName);
      const wanted = artistName.toLocaleLowerCase();
      const hit = people.find(
        (person) =>
          person.roles.includes('artist') && person.name.trim().toLocaleLowerCase() === wanted,
      );
      if (hit) {
        ctx.openDetail(artistTarget(hit));
      } else {
        toast.error(`No artist page found for ${artistName}.`);
      }
    } catch (err: unknown) {
      console.warn('[concerts] artist lookup failed', err);
      toast.error(err instanceof Error ? err.message : 'Failed to look up the artist');
    } finally {
      setFindingArtist(false);
    }
  };

  return (
    <Modal open onClose={ctx.onClose} title={show.name}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void toggleSaved()}
            disabled={saving || !csrfToken}
            aria-pressed={saved}
            className={`tape-deck-btn h-9 px-3 text-micro ${saved ? 'border-amber/60 text-amber' : 'text-ink-secondary'}`}
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Star className={`h-3.5 w-3.5 ${saved ? 'fill-amber' : ''}`} aria-hidden="true" />
            )}
            <span>{saved ? 'Saved' : 'Save'}</span>
          </button>
          <a href={showCalendarUrl(show.id)} download className="tape-deck-btn h-9 px-3 text-micro text-amber">
            <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add to calendar</span>
          </a>
          {ticketHref && (
            <a
              href={ticketHref}
              target="_blank"
              rel="noopener noreferrer"
              className="tape-deck-btn h-9 px-3 text-micro text-amber"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tickets</span>
            </a>
          )}
          {artistName.length >= 2 && (
            <button
              type="button"
              onClick={() => void openArtist()}
              disabled={findingArtist}
              className="tape-deck-btn h-9 px-3 text-micro text-amber"
            >
              {findingArtist ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <User className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Artist</span>
            </button>
          )}
        </div>

        <div className="flex flex-col gap-4 sm:flex-row">
          <div className="h-40 w-40 shrink-0 overflow-hidden rounded-card border border-line-subtle bg-elevated">
            {show.imageUrl ? (
              <img src={show.imageUrl} alt={show.name} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <Music className="h-10 w-10 text-amber/60" aria-hidden="true" />
              </div>
            )}
          </div>
          <div className="min-w-0 space-y-1 text-xs text-ink-secondary">
            {artistName !== '' && <p className="font-semibold text-amber">{artistName}</p>}
            <p className="text-ink">
              {formatConcertDate(show)}
              {startTime !== null && ` • ${startTime}`}
            </p>
            <p>{formatLocation(show)}</p>
            {show.distanceKm !== null && (
              <p className="font-mono">{show.distanceKm.toFixed(1)} km away</p>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
