import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type {
  BookItem,
  RecentRequestItem,
  SeerrMediaDetail,
  SeerrRequestRecord,
} from '@homelobby/shared';
import { makeTestContext } from '../../actions/__tests__/__fixtures__/context';
import {
  bookActionTarget,
  collectionGapVolumeActionTarget,
  mediaRequestRowActionTarget,
  musicDetailActionTarget,
  requestItemActionTarget,
  requestRowActionTarget,
  savedBookActionTarget,
  seerrMediaActionTarget,
} from '../../actions/targets';
import type { TitleActionAdapter, TitleActionContext, TitleActionTarget } from '../../actions/types';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(TEST_DIR, '../..');
const REPO_ROOT = path.resolve(SRC_ROOT, '../..');
const ADAPTERS_DIR = path.resolve(SRC_ROOT, 'actions/adapters');

const CONFIRM_DIALOG_ALLOWLIST: ReadonlySet<string> = new Set([
  // Discard unsaved edits prompt (guards closing an editor, not a destructive button).
  'frontend/src/components/views/AdminOnboardingSection.tsx',
]);

function walkTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
      out.push(...walkTsxFiles(full));
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.tsx') &&
      !entry.name.endsWith('.test.tsx') &&
      !entry.name.endsWith('.spec.tsx')
    ) {
      out.push(full);
    }
  }
  return out;
}

const SEERR_DETAIL: SeerrMediaDetail = {
  id: 603,
  mediaType: 'movie',
  mediaDbId: 42,
  title: 'The Matrix',
  tagline: null,
  overview: 'A computer hacker learns about the true nature of reality.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '1999-03-31',
  runtime: 136,
  voteAverage: null,
  genres: [],
  status: 'pending',
  status4k: 'unknown',
  releaseStatus: null,
  seasons: [],
  trailerUrl: null,
  cast: [],
  recommendations: [],
};

const SEERR_RECORD: SeerrRequestRecord = {
  id: 11,
  mediaType: 'movie',
  mediaId: 603,
  title: 'The Matrix',
  posterUrl: null,
  releaseDate: '1999-03-31',
  status: 'pending',
  mediaStatus: 'pending',
  is4k: false,
  requestedBy: 'alice',
  requestedByViewer: true,
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-01-01T00:00:00Z',
  seasons: [],
};

const MEDIA_RECENT_REQUEST: RecentRequestItem = {
  id: 'seerr:11',
  sourceId: 'seerr',
  domain: 'media',
  mediaType: 'movie',
  externalId: '603',
  title: 'The Matrix',
  subtitle: null,
  imageUrl: null,
  status: 'pending',
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-01-01T00:00:00Z',
  group: null,
  book: null,
};

const BOOK_ITEM: BookItem = {
  id: 42,
  title: 'Dune',
  authors: ['Frank Herbert'],
  published: '1965',
  categories: ['Sci-Fi'],
  summary: 'Desert planet.',
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

function fixtureTargets(): readonly TitleActionTarget[] {
  return [
    seerrMediaActionTarget(SEERR_DETAIL, {
      existingRequest: MEDIA_RECENT_REQUEST,
      onCancelRequest: vi.fn(),
      onViewRequest: vi.fn(),
    }),
    mediaRequestRowActionTarget({
      record: SEERR_RECORD,
      canCancel: true,
      onCancel: vi.fn(),
    }),
    requestItemActionTarget(MEDIA_RECENT_REQUEST, {
      onCancelRequest: vi.fn(),
      onViewRequest: vi.fn(),
    }),
    requestRowActionTarget({
      integration: 'books',
      id: '5',
      title: 'Dune',
      canReport: true,
      issueTarget: { provider: 'books', target: { kind: 'book', id: '42', title: 'Dune' } },
      canCancel: true,
      cancelling: false,
      onCancel: vi.fn(),
      editing: false,
    }),
    bookActionTarget(BOOK_ITEM, { onRequestAudiobook: vi.fn() }),
    musicDetailActionTarget({
      kind: 'album',
      id: 'alb-1',
      title: 'Discovery',
      artist: 'Daft Punk',
      artistDiscoveryId: 'art-1',
      status: 'missing',
    }),
    savedBookActionTarget(
      {
        bookId: 42,
        title: 'Dune',
        authors: ['Frank Herbert'],
        hasCover: false,
        formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
        createdAt: '2026-01-01T00:00:00Z',
      },
      'book',
    ),
    collectionGapVolumeActionTarget({
      id: 'gap-1',
      title: 'Dune Messiah',
      seriesName: 'Dune',
      contentType: 'ebook',
      busy: false,
      canRequest: true,
      onRequest: vi.fn(),
    }),
  ];
}

function fixtureContext(): TitleActionContext {
  return makeTestContext({
    username: 'alice',
    mediaBackend: {
      id: 'seerr',
      label: 'Seerr',
      capabilities: { editSeasons: true, request4k: true, cancelOwn: true },
      viewer: { request4kMovie: true, request4kTv: true },
    },
    issueProviders: [
      {
        id: 'books',
        label: 'Books',
        domain: 'books',
        capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
        maxMessageLength: 500,
        detailFields: [],
        issueTypes: [{ id: 'other', label: 'Other' }],
      },
    ],
  });
}

describe('irreversible actions contract', () => {
  it('every danger TitleActionItem emitted by every adapter has confirm: true', async () => {
    const adapterFiles = fs
      .readdirSync(ADAPTERS_DIR)
      .filter((name) => name.endsWith('.adapter.ts'))
      .sort();

    expect(adapterFiles.length).toBeGreaterThan(0);

    const targets = fixtureTargets();
    const ctx = fixtureContext();
    let checkedDangerCount = 0;

    for (const fileName of adapterFiles) {
      const mod = (await import(path.join(ADAPTERS_DIR, fileName))) as {
        readonly adapter?: TitleActionAdapter;
      };
      expect(mod.adapter, `${fileName} must export 'adapter'`).toBeDefined();
      const adapter = mod.adapter!;

      for (const target of targets) {
        if (!adapter.matches(target)) continue;
        const items = adapter.resolve(target, ctx);
        for (const item of items) {
          if (item.variant === 'danger') {
            checkedDangerCount += 1;
            expect(
              item.confirm,
              `${fileName} emitted danger action '${item.id}' without confirm: true`,
            ).toBe(true);
          }
          for (const sub of item.menuItems ?? []) {
            if (sub.variant === 'danger') {
              checkedDangerCount += 1;
              expect(
                sub.confirm,
                `${fileName} emitted danger menu item '${sub.key}' without confirm: true`,
              ).toBe(true);
            }
          }
        }
      }
    }

    expect(checkedDangerCount).toBeGreaterThanOrEqual(4);
  });

  it('no non-allowlisted .tsx file renders <ConfirmDialog', () => {
    const offenders: string[] = [];
    for (const absPath of walkTsxFiles(SRC_ROOT)) {
      const rel = path.relative(REPO_ROOT, absPath).replace(/\\/g, '/');
      if (rel === 'frontend/src/components/ui/ConfirmDialog.tsx') continue;
      if (CONFIRM_DIALOG_ALLOWLIST.has(rel)) continue;
      const source = fs.readFileSync(absPath, 'utf8');
      if (/<ConfirmDialog(?![A-Za-z0-9_])/.test(source)) {
        offenders.push(rel);
      }
    }

    expect(
      offenders,
      `Irreversible actions use ConfirmButton (CLAUDE.md invariant 9). Found <ConfirmDialog in:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });
});
