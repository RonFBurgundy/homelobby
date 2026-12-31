import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { TasteSettings } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { replaceUserDeniedFeatures } from '../db/featureAccess.js';
import { createSeerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  MusicTasteUnavailableError,
  searchGenres,
  type MusicTasteSource,
} from '../services/musicTaste/index.js';
import {
  createLibraryIndexService,
  createLibraryTitleSourceRegistry,
  createMusicLibraryTitleSource,
  type LibraryTitleSource,
} from '../services/libraryIndex/index.js';
import type { MusicLibrarySource } from '../services/musicLibrary/index.js';

const settings = (patch: Partial<TasteSettings>): TasteSettings => ({
  likedGenres: [],
  hiddenGenres: [],
  moreArtists: [],
  hiddenArtists: [],
  suggestedGenres: [],
  ...patch,
});

function fakeSource(read: () => Promise<TasteSettings>): MusicTasteSource {
  const fail = async (): Promise<never> => {
    throw new Error('not used');
  };
  return {
    id: 'fakefm',
    label: 'Fake FM',
    isConfigured: () => true,
    isAvailableFor: () => true,
    tasteMap: fail,
    tasteSettings: read,
    setLikedGenres: fail,
    feedback: fail,
    undoFeedback: fail,
    recordEvent: fail,
  };
}

function library(format: string, genres: string[]): LibraryTitleSource {
  return {
    id: `fake-${format}`,
    format,
    isConfigured: () => true,
    async *listAllTitles() {
      yield { externalId: '1', title: `A ${format}`, authors: [], genres };
    },
  };
}

describe('GET /api/music/taste/genres/search', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(
    source: MusicTasteSource,
    libraries: LibraryTitleSource[] = [],
    denied: readonly string[] = [],
  ): Promise<string> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55601',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    if (denied.length > 0) replaceUserDeniedFeatures(db, user.subject ?? '', denied);
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const sources = createLibraryTitleSourceRegistry(libraries);
    // Index into the app's database first; the app reads the same table.
    await createLibraryIndexService({ db, sources, logger: { info() {}, warn() {} } }).refresh();
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config }),
      extraMusicTasteSources: [source],
      logger: false,
    });
    return `${SESSION_COOKIE_NAME}=${session.rawToken}`;
  }

  const search = (cookie: string, query: string) =>
    app!.inject({ method: 'GET', url: `/api/music/taste/genres/search${query}`, headers: { cookie } });

  it('requires a session', async () => {
    await setup(fakeSource(async () => settings({})));
    const res = await search('', '?q=rock');
    expect(res.statusCode).toBe(401);
  });

  it('rejects a missing, blank or over-long query', async () => {
    const cookie = await setup(fakeSource(async () => settings({})));
    for (const query of ['', '?q=', '?q=%20%20', `?q=${'a'.repeat(61)}`, '?q=a&q=b']) {
      expect((await search(cookie, query)).statusCode, query).toBe(400);
    }
    expect((await search(cookie, `?q=${'a'.repeat(60)}`)).statusCode).toBe(200);
  });

  it('unites taste and music library genres, deduped and case-insensitive', async () => {
    const cookie = await setup(
      fakeSource(async () =>
        settings({ likedGenres: ['nu disco'], hiddenGenres: ['Disco Polo'], suggestedGenres: ['disco'] }),
      ),
      [library('music', ['Nu-Disco', 'Italo Disco']), library('ebook', ['Disco Histories'])],
    );
    const res = await search(cookie, '?q=DISCO');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ genres: ['disco', 'Disco Polo', 'Italo Disco', 'nu disco'] });
  });

  it('leaves out library genres for a user denied the music library', async () => {
    const cookie = await setup(
      fakeSource(async () => settings({ likedGenres: ['disco'] })),
      [library('music', ['Italo Disco'])],
      ['music_library'],
    );
    const res = await search(cookie, '?q=disco');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ genres: ['disco'] });
  });

  it('caps the results at 25', async () => {
    const many = Array.from({ length: 40 }, (_, i) => `rock ${String(i).padStart(2, '0')}`);
    const cookie = await setup(fakeSource(async () => settings({ suggestedGenres: many })));
    const res = await search(cookie, '?q=rock');
    expect(res.json<{ genres: string[] }>().genres).toEqual(many.slice(0, 25));
  });

  it('still answers from the library when the taste source is down', async () => {
    const cookie = await setup(
      fakeSource(async () => {
        throw new MusicTasteUnavailableError('down');
      }),
      [library('music', ['Shoegaze'])],
    );
    const res = await search(cookie, '?q=shoe');
    expect(res.json()).toEqual({ genres: ['Shoegaze'] });
  });

  it('indexes the genres of music library albums', async () => {
    const source = {
      sourceId: 'fake-music',
      isAvailable: () => true,
      listAlbums: async () => ({
        items: [
          { id: 'a1', title: 'Loveless', artist: 'MBV', genres: ['Shoegaze'], coverUrl: null, musicBrainzId: null },
        ],
        hasMore: false,
      }),
    } as unknown as MusicLibrarySource;
    const cookie = await setup(fakeSource(async () => settings({})), [createMusicLibraryTitleSource(source)]);
    expect((await search(cookie, '?q=gaze')).json()).toEqual({ genres: ['Shoegaze'] });
  });

  it('puts names that start with the query first', () => {
    expect(searchGenres([['indie rock', 'rock', 'Rockabilly']], 'rock', 10)).toEqual([
      'rock',
      'Rockabilly',
      'indie rock',
    ]);
  });
});
