import { useCallback, useEffect, useRef, useState } from "react";
import type { MusicArtistProfile } from "@homelobby/shared";
import { fetchMusicArtistProfile } from "../../../services";

export interface UseMusicArtistProfileReturn {
  readonly profile: MusicArtistProfile | null;
  readonly loading: boolean;
  /** The profile could not be loaded (older TrackSeerr, unknown artist, upstream error): callers fall back to the plain artist view. */
  readonly failed: boolean;
  /** Reload in the background; the current profile stays on screen. */
  readonly refetch: () => Promise<void>;
}

/** Loads one artist profile by catalogue id; a null id means "do not load". */
export function useMusicArtistProfile(
  discoveryId: string | null,
): UseMusicArtistProfileReturn {
  const idRef = useRef<string | null>(discoveryId);
  idRef.current = discoveryId;
  const generation = useRef<number>(0);
  const [profile, setProfile] = useState<MusicArtistProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(discoveryId !== null);
  const [failed, setFailed] = useState<boolean>(false);

  const load = useCallback(async (background: boolean): Promise<void> => {
    const id = idRef.current;
    const ticket = ++generation.current;
    if (id === null) return;
    if (!background) {
      setLoading(true);
      setProfile(null);
    }
    setFailed(false);
    try {
      const data = await fetchMusicArtistProfile({ discoveryId: id });
      if (ticket === generation.current) setProfile(data);
    } catch (err: unknown) {
      if (ticket !== generation.current) return;
      console.warn(
        "Artist profile unavailable, using the plain artist view",
        err,
      );
      if (!background) setFailed(true);
    } finally {
      if (ticket === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (discoveryId === null) {
      generation.current += 1;
      setProfile(null);
      setLoading(false);
      setFailed(false);
      return;
    }
    void load(false);
    return () => {
      generation.current += 1;
    };
  }, [discoveryId, load]);

  const refetch = useCallback((): Promise<void> => load(true), [load]);

  return { profile, loading, failed, refetch };
}
