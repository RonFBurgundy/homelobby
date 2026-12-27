import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { emptyParsed, parseHistoryFile } from '../spotifyHistoryParse';
import { addTakeoutRows, isTakeoutHistory } from '../ytmusicHistoryParse';

interface EntryOptions {
  vid?: string;
  time?: string;
  header?: string;
  host?: string;
  prefix?: string;
  suffix?: string;
}

function entry(
  title: string,
  channel: string | null,
  {
    vid = 'abc123XYZ_-',
    time = '2024-03-01T18:22:05.123Z',
    header = 'YouTube Music',
    host = 'music.youtube.com',
    prefix = 'Watched ',
    suffix = '',
  }: EntryOptions = {},
): Record<string, unknown> {
  const row: Record<string, unknown> = {
    header,
    title: `${prefix}${title}${suffix}`,
    titleUrl: `https://${host}/watch?v=${vid}`,
    time,
    products: ['YouTube'],
    activityControls: ['YouTube watch history'],
  };
  if (channel !== null) {
    row.subtitles = [{ name: channel, url: 'https://www.youtube.com/channel/UC1' }];
  }
  return row;
}

function parseRows(rows: unknown[]) {
  const out = emptyParsed();
  out.service = 'ytmusic';
  addTakeoutRows(rows, out);
  return out;
}

describe('ytmusicHistoryParse', () => {
  it('keeps only YouTube Music rows and drops plain YouTube, removed, missing-channel, and non-object rows', () => {
    const rows: unknown[] = [
      entry('Tongues & Teeth', 'The Crane Wives - Topic', { time: '2024-03-01T18:00:00Z' }),
      entry('Cat video', 'Some Channel', {
        header: 'YouTube',
        host: 'www.youtube.com',
        time: '2024-03-01T18:05:00Z',
      }),
      {
        header: 'YouTube',
        title: 'Watched a video that has been removed',
        titleUrl: 'https://www.youtube.com/watch?v=gone',
        time: '2024-03-01T18:10:00Z',
      },
      {
        header: 'YouTube Music',
        title: 'Watched No Channel',
        titleUrl: 'https://music.youtube.com/watch?v=n1',
        time: '2024-03-01T18:12:00Z',
      },
      entry('Second Song', 'Beta - Topic', { time: '2024-03-01T18:20:00Z' }),
      'not a dict',
    ];

    const parsed = parseRows(rows);
    expect(parsed.plays.map((p) => [p.a, p.t])).toEqual([
      ['The Crane Wives', 'Tongues & Teeth'],
      ['Beta', 'Second Song'],
    ]);
    expect(parsed.rowsSeen).toBe(5);
    expect(parsed.skippedOther).toBe(4);
    expect(parsed.plays.every((p) => p.ms === undefined)).toBe(true);
  });

  it('treats music.youtube.com host as YouTube Music even when header is plain YouTube', () => {
    const parsed = parseRows([entry('Song', 'Someone - Topic', { header: 'YouTube' })]);
    expect(parsed.plays).toHaveLength(1);
    expect(parsed.plays[0]?.t).toBe('Song');
  });

  it('parses Topic channels and strips Watched prefix', () => {
    const parsed = parseRows([entry('Tongues & Teeth', 'The Crane Wives - Topic')]);
    expect(parsed.plays[0]).toEqual({
      a: 'The Crane Wives',
      t: 'Tongues & Teeth',
      l: null,
      p: '2024-03-01T18:22:05Z',
      v: 'abc123XYZ_-',
    });
  });

  it('splits artist - title, strips junk tags, and handles en/em dashes', () => {
    const mv = parseRows([entry('Hozier - Take Me To Church (Official Video)', 'HozierVEVO')]);
    expect([mv.plays[0]?.a, mv.plays[0]?.t]).toEqual(['Hozier', 'Take Me To Church']);

    const enDash = parseRows([entry('Artist \u2013 Name [HD] (Lyrics)', 'Some Uploader')]);
    expect([enDash.plays[0]?.a, enDash.plays[0]?.t]).toEqual(['Artist', 'Name']);

    const emDash = parseRows([entry("L'Impératrice \u2014 SONATE PACIFIQUE", "L'Impératrice")]);
    expect([emDash.plays[0]?.a, emDash.plays[0]?.t]).toEqual(["L'Impératrice", 'SONATE PACIFIQUE']);
  });

  it('swaps artist and title on a dash when the right side matches the channel', () => {
    const swapped = parseRows([entry('MAKEherSAY - Connor Gilbert', 'Connor Gilbert')]);
    expect([swapped.plays[0]?.a, swapped.plays[0]?.t]).toEqual(['Connor Gilbert', 'MAKEherSAY']);

    const normal = parseRows([entry('ASHS - 3AM (lyrics)', 'MrSuicideSheep')]);
    expect([normal.plays[0]?.a, normal.plays[0]?.t]).toEqual(['ASHS', '3AM']);
  });

  it('splits on pipe only when the left side matches the channel', () => {
    const piped = parseRows([
      entry('Great Mountain Fire || CAROLINE [OFFICIAL VIDEO]', 'Great Mountain Fire'),
    ]);
    expect([piped.plays[0]?.a, piped.plays[0]?.t]).toEqual(['Great Mountain Fire', 'CAROLINE']);

    const keptWhole = parseRows([entry('Summer Nights | Grease | CLIP', 'Paramount Movies')]);
    expect([keptWhole.plays[0]?.a, keptWhole.plays[0]?.t]).toEqual([
      'Paramount Movies',
      'Summer Nights | Grease | CLIP',
    ]);
  });

  it('strips wrapping straight and curly quotes from split titles', () => {
    const straight = parseRows([entry('Deca - "Mammon\'s Mantra"', 'Deca Music')]);
    expect([straight.plays[0]?.a, straight.plays[0]?.t]).toEqual(['Deca', "Mammon's Mantra"]);

    const curly = parseRows([entry('Deca - \u201cMammon\u2019s Mantra\u201d', 'Deca Music')]);
    expect(curly.plays[0]?.t).toBe('Mammon\u2019s Mantra');
  });

  it('strips trailing VEVO from channel name when there is no title split', () => {
    const parsed = parseRows([entry('Shake It Off', 'TaylorSwiftVEVO')]);
    expect([parsed.plays[0]?.a, parsed.plays[0]?.t]).toEqual(['TaylorSwift', 'Shake It Off']);
  });

  it('keeps meaningful version tags while stripping trailing junk tags', () => {
    const rows = [
      entry('Song A (Live)', 'Band - Topic', { time: '2024-03-01T10:00:00Z' }),
      entry('Song B (Acoustic)', 'Band - Topic', { time: '2024-03-01T10:05:00Z' }),
      entry('Song C (feat. Guest) (Official Audio)', 'Band - Topic', {
        time: '2024-03-01T10:10:00Z',
      }),
    ];
    expect(parseRows(rows).plays.map((p) => p.t)).toEqual([
      'Song A (Live)',
      'Song B (Acoustic)',
      'Song C (feat. Guest)',
    ]);
  });

  it('strips known localized prefixes/suffixes and falls back to common-prefix detection', () => {
    const spanish = parseRows([entry('Canción Uno', 'Artista - Topic', { prefix: 'Has visto ' })]);
    expect([spanish.plays[0]?.a, spanish.plays[0]?.t]).toEqual(['Artista', 'Canción Uno']);

    const german = parseRows([
      entry('Lied Eins', 'Kuenstler - Topic', { prefix: '', suffix: ' angesehen' }),
    ]);
    expect([german.plays[0]?.a, german.plays[0]?.t]).toEqual(['Kuenstler', 'Lied Eins']);

    const titles = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];
    const customPrefixRows = Array.from({ length: 10 }, (_, i) =>
      entry(titles[i % 5] ?? 'Alpha', 'Band - Topic', {
        prefix: 'Zzz qqq ',
        time: `2024-03-01T10:${String(i).padStart(2, '0')}:00Z`,
      }),
    );
    expect(new Set(parseRows(customPrefixRows).plays.map((p) => p.t))).toEqual(new Set(titles));

    // Too few rows without a known prefix -> no common-prefix stripping
    const twoRows = [
      entry('Alpha', 'Band - Topic', { prefix: 'Zzz qqq ', time: '2024-03-01T10:00:00Z' }),
      entry('Bravo', 'Band - Topic', { prefix: 'Zzz qqq ', time: '2024-03-01T10:01:00Z' }),
    ];
    expect(parseRows(twoRows).plays.map((p) => p.t)).toEqual(['Zzz qqq Alpha', 'Zzz qqq Bravo']);
  });

  it('extracts valid video ids, omits missing/invalid ones, and deduplicates identical plays', () => {
    const withVid = parseRows([
      entry('Song', 'Band - Topic', { vid: 'dQw4w9WgXcQ', time: '2024-03-01T18:22:05.123Z' }),
    ]);
    expect(withVid.plays[0]?.v).toBe('dQw4w9WgXcQ');
    expect(withVid.plays[0]?.p).toBe('2024-03-01T18:22:05Z');

    const noVidRow = entry('Song', 'Band - Topic');
    noVidRow.titleUrl = 'https://music.youtube.com/playlist';
    expect(parseRows([noVidRow]).plays[0]?.v).toBeUndefined();

    const dup = entry('Song', 'Band - Topic');
    const deduped = parseRows([dup, { ...dup }]);
    expect(deduped.plays).toHaveLength(1);
    expect(deduped.skippedOther).toBe(1);
  });

  it('isTakeoutHistory rejects Spotify shapes and detects Takeout via parseHistoryFile', async () => {
    expect(isTakeoutHistory([entry('S', 'B - Topic')])).toBe(true);
    expect(isTakeoutHistory([{ ts: 'x', titleUrl: 'u', time: 't' }])).toBe(false);
    expect(isTakeoutHistory([{ endTime: 'x', artistName: 'a' }])).toBe(false);
    expect(isTakeoutHistory([])).toBe(false);

    const rows = [entry('Song', 'Band - Topic', { vid: 'abc_-123' })];
    const zip = zipSync({
      'Takeout/YouTube and YouTube Music/history/Watch-History.json': strToU8(JSON.stringify(rows)),
      'Takeout/YouTube and YouTube Music/history/search-history.json': strToU8('[{"x":1}]'),
    });
    const parsed = await parseHistoryFile(new File([Uint8Array.from(zip)], 'takeout.zip'));
    expect(parsed.service).toBe('ytmusic');
    expect(parsed.plays).toEqual([
      {
        a: 'Band',
        t: 'Song',
        l: null,
        p: '2024-03-01T18:22:05Z',
        v: 'abc_-123',
      },
    ]);
  });
});
