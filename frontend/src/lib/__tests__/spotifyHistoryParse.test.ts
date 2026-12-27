import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  MAX_MS_PLAYED,
  batchPlays,
  emptyParsed,
  isHistoryMember,
  parseHistoryFile,
  rowToPlay,
  type CompactPlay,
} from '../spotifyHistoryParse';

describe('spotifyHistoryParse', () => {
  it('parses extended streaming history, Account Data, and endsong rows with exact UTC start time', () => {
    // End: 2024-03-01T12:10:00Z, played: 60_000 ms => start: 2024-03-01T12:09:00Z
    const extended = rowToPlay({
      ts: '2024-03-01T12:10:00Z',
      ms_played: 60_000,
      master_metadata_track_name: 'Nights',
      master_metadata_album_artist_name: 'Frank Ocean',
      master_metadata_album_album_name: 'Blonde',
    });
    expect(extended).toEqual({
      short: false,
      play: {
        a: 'Frank Ocean',
        t: 'Nights',
        l: 'Blonde',
        p: '2024-03-01T12:09:00Z',
        ms: 60_000,
      },
    });

    // Account Data: "YYYY-MM-DD HH:MM" treated as UTC, album is null
    const accountData = rowToPlay({
      endTime: '2024-04-10 08:30',
      msPlayed: 120_000,
      artistName: 'Daft Punk',
      trackName: 'Voyager',
    });
    expect(accountData).toEqual({
      short: false,
      play: {
        a: 'Daft Punk',
        t: 'Voyager',
        l: null,
        p: '2024-04-10T08:28:00Z',
        ms: 120_000,
      },
    });

    // Endsong row with timezone offset and milliseconds
    const endsong = rowToPlay({
      ts: '2024-05-01T10:01:30.500+02:00',
      ms_played: 90_500,
      master_metadata_track_name: 'Teardrop',
      master_metadata_album_artist_name: 'Massive Attack',
      master_metadata_album_album_name: 'Mezzanine',
    });
    expect(endsong).toEqual({
      short: false,
      play: {
        a: 'Massive Attack',
        t: 'Teardrop',
        l: 'Mezzanine',
        p: '2024-05-01T08:00:00Z',
        ms: 90_500,
      },
    });
  });

  it('skips and counts short plays, podcasts, video/missing fields, huge ms, pre-2006, and future rows', async () => {
    const futureIso = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const rows = [
      // Valid music play
      {
        ts: '2024-01-01T01:00:00Z',
        ms_played: 45_000,
        master_metadata_track_name: 'Real Track',
        master_metadata_album_artist_name: 'Real Artist',
        master_metadata_album_album_name: 'Album',
      },
      // Short (< 30s)
      {
        ts: '2024-01-01T02:00:00Z',
        ms_played: 29_999,
        master_metadata_track_name: 'Skipped Short',
        master_metadata_album_artist_name: 'Real Artist',
      },
      // Podcast episode (no track/artist metadata)
      {
        ts: '2024-01-01T03:00:00Z',
        ms_played: 120_000,
        master_metadata_track_name: null,
        master_metadata_album_artist_name: null,
        episode_name: 'Episode 1',
        episode_show_name: 'Show',
      },
      // Huge ms (> 86_400_000)
      {
        ts: '2024-01-01T04:00:00Z',
        ms_played: MAX_MS_PLAYED + 1,
        master_metadata_track_name: 'Too Long',
        master_metadata_album_artist_name: 'Artist',
      },
      // Future start
      {
        ts: futureIso,
        ms_played: 60_000,
        master_metadata_track_name: 'Future Song',
        master_metadata_album_artist_name: 'Artist',
      },
      // Pre-2006 start
      {
        ts: '2005-12-31T23:59:59Z',
        ms_played: 60_000,
        master_metadata_track_name: 'Old Song',
        master_metadata_album_artist_name: 'Artist',
      },
      // Bad timestamp
      {
        ts: 'not-a-date',
        ms_played: 60_000,
        master_metadata_track_name: 'Bad Date',
        master_metadata_album_artist_name: 'Artist',
      },
    ];

    const file = new File([JSON.stringify(rows)], 'StreamingHistory_music_0.json', {
      type: 'application/json',
    });
    const out = await parseHistoryFile(file);
    expect(out.filesRead).toBe(1);
    expect(out.rowsSeen).toBe(7);
    expect(out.plays).toHaveLength(1);
    expect(out.plays[0]?.t).toBe('Real Track');
    expect(out.skippedShort).toBe(1);
    expect(out.skippedOther).toBe(5);
  });

  it('reads only matching audio history files from a ZIP, ignoring video JSON and PDFs', async () => {
    expect(isHistoryMember('Spotify Extended Streaming History/Streaming_History_Audio_2024_0.json')).toBe(true);
    expect(isHistoryMember('Spotify Extended Streaming History/Streaming_History_Video_2024_0.json')).toBe(false);
    expect(isHistoryMember('MyData/ReadMeFirst.pdf')).toBe(false);

    const audioRows = [
      {
        ts: '2024-06-01T15:00:00Z',
        ms_played: 180_000,
        master_metadata_track_name: 'Archangel',
        master_metadata_album_artist_name: 'Burial',
        master_metadata_album_album_name: 'Untrue',
      },
    ];
    const videoRows = [
      {
        ts: '2024-06-01T16:00:00Z',
        ms_played: 180_000,
        master_metadata_track_name: 'Video Track',
        master_metadata_album_artist_name: 'Video Artist',
      },
    ];

    const zipped = zipSync({
      'Spotify Extended Streaming History/Streaming_History_Audio_2024_0.json': strToU8(JSON.stringify(audioRows)),
      'Spotify Extended Streaming History/Streaming_History_Video_2024_0.json': strToU8(JSON.stringify(videoRows)),
      'Spotify Extended Streaming History/ReadMeFirst.pdf': strToU8('%PDF-1.4 fake pdf'),
    });
    const zipBytes = Uint8Array.from(zipped);
    const zipFile = new File([zipBytes], 'my_spotify_data.zip', { type: 'application/zip' });

    const progressUpdates: Array<{ filesRead: number; playsFound: number }> = [];
    const parsed = await parseHistoryFile(zipFile, (p) => progressUpdates.push(p));

    expect(parsed.filesRead).toBe(1);
    expect(parsed.service).toBe('spotify');
    expect(parsed.plays).toEqual([
      {
        a: 'Burial',
        t: 'Archangel',
        l: 'Untrue',
        p: '2024-06-01T14:57:00Z',
        ms: 180_000,
      },
    ]);
    expect(progressUpdates).toEqual([{ filesRead: 1, playsFound: 1, service: 'spotify' }]);
  });

  it('batchPlays respects 5000 plays and 800 KB JSON limits', () => {
    const smallPlay: CompactPlay = {
      a: 'A',
      t: 'T',
      l: null,
      p: '2024-01-01T00:00:00Z',
      ms: 60_000,
    };
    const manyPlays = Array.from({ length: 5005 }, () => smallPlay);
    const countBatches = batchPlays(manyPlays);
    expect(countBatches).toHaveLength(2);
    expect(countBatches[0]).toHaveLength(5000);
    expect(countBatches[1]).toHaveLength(5);

    const largePlay: CompactPlay = {
      a: 'A'.repeat(400),
      t: 'T'.repeat(400),
      l: 'L'.repeat(400),
      p: '2024-01-01T00:00:00Z',
      ms: 60_000,
    };
    const heavyPlays = Array.from({ length: 900 }, () => largePlay);
    const sizeBatches = batchPlays(heavyPlays);
    expect(sizeBatches.length).toBeGreaterThan(1);
    const encoder = new TextEncoder();
    for (const batch of sizeBatches) {
      expect(batch.length).toBeLessThanOrEqual(5000);
      expect(encoder.encode(JSON.stringify({ plays: batch, batchNo: 0 })).length).toBeLessThan(850 * 1024);
      expect(encoder.encode(JSON.stringify(batch)).length).toBeLessThanOrEqual(800 * 1024);
    }

    expect(emptyParsed()).toEqual({
      service: 'spotify',
      plays: [],
      rowsSeen: 0,
      skippedShort: 0,
      skippedOther: 0,
      filesRead: 0,
    });
  });

  it('detects YouTube Music Takeout JSON and ZIPs and refuses HTML or mixed exports', async () => {
    const takeout = [
      {
        header: 'YouTube Music',
        title: 'Watched Tongues & Teeth',
        titleUrl: 'https://music.youtube.com/watch?v=abc_-123456',
        time: '2024-03-01T18:22:05.123Z',
        subtitles: [{ name: 'The Crane Wives - Topic' }],
      },
      {
        header: 'YouTube',
        title: 'Watched Cat',
        titleUrl: 'https://www.youtube.com/watch?v=x',
        time: '2024-03-01T18:30:00Z',
        subtitles: [{ name: 'Cats' }],
      },
    ];

    // Bare JSON file -> service: 'ytmusic'
    const jsonFile = new File([JSON.stringify(takeout)], 'watch-history.json', {
      type: 'application/json',
    });
    const jsonOut = await parseHistoryFile(jsonFile);
    expect(jsonOut.service).toBe('ytmusic');
    expect(jsonOut.plays).toEqual([
      {
        a: 'The Crane Wives',
        t: 'Tongues & Teeth',
        l: null,
        p: '2024-03-01T18:22:05Z',
        v: 'abc_-123456',
      },
    ]);

    // In-memory ZIP with Takeout/YouTube and YouTube Music/history/watch-history.json -> service: 'ytmusic'
    const takeoutZip = zipSync({
      'Takeout/YouTube and YouTube Music/history/watch-history.json': strToU8(JSON.stringify(takeout)),
      'Takeout/YouTube and YouTube Music/history/search-history.json': strToU8(JSON.stringify([{ x: 1 }])),
    });
    const zipOut = await parseHistoryFile(new File([Uint8Array.from(takeoutZip)], 'takeout.zip'));
    expect(zipOut.service).toBe('ytmusic');
    expect(zipOut.plays).toHaveLength(1);

    // HTML file (bare with BOM and inside ZIP) -> HTML message
    const htmlMessage =
      "That's the HTML version of your Google Takeout history. Export it again and choose JSON as the format for YouTube history.";
    const htmlFile = new File(['\uFEFF  <html><body></body></html>'], 'watch-history.html', {
      type: 'text/html',
    });
    await expect(parseHistoryFile(htmlFile)).rejects.toThrow(htmlMessage);

    const htmlZip = zipSync({
      'Takeout/YouTube and YouTube Music/history/watch-history.html': strToU8('<html></html>'),
    });
    await expect(
      parseHistoryFile(new File([Uint8Array.from(htmlZip)], 'takeout-html.zip')),
    ).rejects.toThrow(htmlMessage);

    // Spotify + Takeout files together -> mixed message
    const spotifyRows = [
      {
        ts: '2024-06-01T15:00:00Z',
        ms_played: 180_000,
        master_metadata_track_name: 'Archangel',
        master_metadata_album_artist_name: 'Burial',
        master_metadata_album_album_name: 'Untrue',
      },
    ];
    const mixedZip = zipSync({
      'Spotify/Streaming_History_Audio_2024.json': strToU8(JSON.stringify(spotifyRows)),
      'Takeout/YouTube and YouTube Music/history/watch-history.json': strToU8(JSON.stringify(takeout)),
    });
    await expect(
      parseHistoryFile(new File([Uint8Array.from(mixedZip)], 'mixed.zip')),
    ).rejects.toThrow('Pick Spotify files or YouTube Music files, not both at once.');

    // Spotify JSON -> service: 'spotify'
    const spotifyOut = await parseHistoryFile(
      new File([JSON.stringify(spotifyRows)], 'Streaming_History_Audio_2024.json'),
    );
    expect(spotifyOut.service).toBe('spotify');
  });
});
