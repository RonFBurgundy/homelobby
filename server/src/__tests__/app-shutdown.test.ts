import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import {
  createLibraryTitleSourceRegistry,
  type LibraryTitleSource,
} from '../services/libraryIndex/index.js';

describe('ordered shutdown', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lets an in-flight library index rebuild finish before the database closes', async () => {
    const events: string[] = [];
    const realClose = Database.prototype.close;
    vi.spyOn(Database.prototype, 'close').mockImplementation(function (this: Database.Database) {
      events.push('db-closed');
      return realClose.call(this);
    });

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void = () => undefined;
    const sourceStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const slow: LibraryTitleSource = {
      id: 'calibre-web',
      format: 'ebook',
      isConfigured: () => true,
      async *listAllTitles() {
        started();
        await gate;
        events.push('rebuild-read-finished');
        yield { externalId: '1', title: 'Book', authors: ['A. Author'] };
      },
    };

    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'test-session-secret-0123456789abcdef' }),
      logger: false,
      startBackgroundWorkers: true,
      integrations: createDefaultIntegrationRegistry(),
      libraryTitleSources: createLibraryTitleSourceRegistry([slow]),
      libraryIndexTiming: { startupDelayMs: 5, intervalMs: 60_000 },
      statusEngine: {
        runOnce: async () => undefined,
        start: () => undefined,
        stop: async () => undefined,
        getStatusForUser: () => ({ services: [] }) as never,
      },
    });
    await sourceStarted;
    const closing = app.close();
    setTimeout(release, 50);
    await closing;

    expect(events).toEqual(['rebuild-read-finished', 'db-closed']);
  });
});
