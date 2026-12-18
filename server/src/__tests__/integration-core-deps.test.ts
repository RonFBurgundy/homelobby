import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { CreateBookRequest } from '@homelobby/shared';
import type { SourceRecentRequestItem } from '../services/requests/types.js';
import { UserStatsFooterResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createBookRequest } from '../db/bookRequests.js';
import {
  createDefaultIntegrationRegistry,
  seerrDescriptor,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import type { BookLibraryProvider } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

const SERVICES_DIR = fileURLToPath(new URL('../services/', import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe('services modules load in isolation (no import-cycle TDZ)', () => {
  const barrels = readdirSync(SERVICES_DIR)
    .filter((entry) => statSync(path.join(SERVICES_DIR, entry)).isDirectory())
    .map((entry) => path.join(SERVICES_DIR, entry, 'index.js'))
    .filter((file) => {
      try {
        return statSync(file.replace(/\.js$/, '.ts')).isFile();
      } catch {
        return false;
      }
    });

  it('finds the barrels it is meant to guard', () => {
    expect(barrels.map((b) => path.basename(path.dirname(b))).sort()).toEqual(
      expect.arrayContaining(['availability', 'issues', 'libraryIndex', 'notifications', 'onboarding', 'quotas', 'requests', 'stats', 'webhooks']),
    );
  });

  it.each(barrels.map((b) => [path.basename(path.dirname(b)), b] as const))(
    'imports services/%s/index first in a fresh module graph',
    async (_name, file) => {
      vi.resetModules();
      const mod: Record<string, unknown> = await import(/* @vite-ignore */ file);
      expect(Object.keys(mod).length).toBeGreaterThan(0);
      for (const [key, value] of Object.entries(mod)) {
        expect(value, `export ${key}`).not.toBeUndefined();
      }
    },
  );

  it('no service module value-imports the integration descriptors, except the env sync that is not an adapter dependency', () => {
    const offenders = walk(SERVICES_DIR)
      .filter((file) => file.endsWith('.ts'))
      .filter((file) => /^import (?!type )[^;]*from '(?:\.\.\/)+integrations\//m.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(SERVICES_DIR, file));
    expect(offenders).toEqual(['envServiceSync.ts']);
  });
});

interface FakeflixClient {
  readonly titles: () => Promise<readonly string[]>;
  readonly availableTitles: string[];
}

function createFakeflixClient(): FakeflixClient {
  return {
    titles: async () => ['Fakeflix Original'],
    availableTitles: [],
  };
}

const fakeflixSeenSeerr = vi.fn<(present: boolean) => void>();

/** ONE descriptor: its own client plus a request source, a user stat provider and an availability listener. */
function fakeflixDescriptor(client: FakeflixClient): IntegrationDescriptor<FakeflixClient> {
  return {
    slug: 'fakeflix',
    name: 'Fakeflix',
    description: 'A fake second integration with its own client',
    categories: ['media'],
    icon: 'film',
    envKeys: [],
    capabilities: [],
    register: {
      requestSources: (registry, { client: own, clients }) => {
        fakeflixSeenSeerr(clients.get(seerrDescriptor) !== undefined);
        if (!own) return;
        registry.register({
          id: 'fakeflix',
          label: 'Fakeflix',
          domain: 'media',
          mediaTypes: ['movie'],
          nativeInbox: false,
          isConfigured: () => true,
          listRecent: async () => {
            const [title = ''] = await own.titles();
            const item: SourceRecentRequestItem = {
              id: 'fakeflix-1',
              domain: 'media',
              mediaType: 'movie',
              externalId: 'ff-1',
              title,
              subtitle: null,
              imageUrl: null,
              status: 'pending',
              requestedBy: 'alice',
              createdAt: '2026-01-01T00:00:00.000Z',
              group: null,
              book: null,
            };
            return [item];
          },
        });
      },
      userStats: (registry, { client: own }) => {
        if (!own) return;
        registry.register({
          id: 'fakeflix',
          serviceSlug: 'fakeflix',
          isConfigured: () => true,
          getStats: async () => [
            { id: 'titles', label: 'Titles', value: String((await own.titles()).length), serviceSlug: 'fakeflix' },
          ],
        });
      },
      availabilityListeners: (registry, { client: own }) => {
        if (!own) return;
        registry.register({
          id: 'fakeflix-available',
          onAvailable: (record) => {
            own.availableTitles.push(record.title);
          },
        });
      },
    },
    create: () => ({ provider: client }),
  };
}

function libraryWith(title: string): BookLibraryProvider {
  return {
    isConfigured: true,
    listBooks: vi.fn(async () => ({
      configured: true,
      feed: 'all' as const,
      query: '',
      hasMore: false,
      nextOffset: null,
      books: [
        {
          id: 1,
          title,
          authors: ['Ann Author'],
          summary: '',
          published: '',
          categories: [],
          hasCover: false,
          formats: [{ format: 'epub' as const, label: 'EPUB', mimeType: 'application/epub+zip' }],
        },
      ],
    })),
    fetchCover: vi.fn(async () => null),
    fetchDownload: vi.fn(async () => null),
  };
}

describe('fakeflix with its own client: one descriptor, no core edits', () => {
  it('contributes a request source, a user stat provider and an availability listener from its client', async () => {
    const client = createFakeflixClient();
    const integrations = createDefaultIntegrationRegistry();
    integrations.register(fakeflixDescriptor(client));
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: '77701',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const headers = {
      cookie: `${SESSION_COOKIE_NAME}=${createSession(db, { userId: alice.id, ttlDays: 7 }, config.sessionSecret).rawToken}`,
    };
    // Only an extra descriptor is passed to buildApp (plus the existing library test seam).
    const app = await buildApp({
      config,
      db,
      logger: false,
      integrations,
      calibreWeb: libraryWith('Present Book'),
      startBackgroundWorkers: false,
    });
    try {
      expect(fakeflixSeenSeerr).toHaveBeenCalledWith(true);

      const recent = await app.inject({ method: 'GET', url: '/api/requests/recent', headers });
      expect(recent.statusCode).toBe(200);
      expect(recent.json<{ items: { id: string; title: string }[] }>().items).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'fakeflix-1', title: 'Fakeflix Original' })]),
      );

      const footer = await app.inject({ method: 'GET', url: '/api/stats/footer', headers });
      expect(footer.statusCode).toBe(200);
      const ids = UserStatsFooterResponseSchema.parse(footer.json()).stats.map((s) => s.id);
      expect(ids).toEqual(expect.arrayContaining(['fakeflix:titles']));

      const input: CreateBookRequest = {
        kind: 'ebook',
        title: 'Present Book',
        authors: ['Ann Author'],
        provider: null,
        coverUrl: null,
        externalId: null,
        publishYear: null,
        isbn: null,
        seriesName: null,
        seriesPosition: null,
        sourceUrl: null,
        note: '',
      };
      createBookRequest(db, alice, input);
      const list = await app.inject({ method: 'GET', url: '/api/requests/books', headers });
      expect(list.statusCode).toBe(200);
      // Closing drains the reconciler, so the listener has run by now.
      await app.close();
      expect(client.availableTitles).toEqual(['Present Book']);
    } finally {
      await app.close();
      db.close();
    }
  });
});
