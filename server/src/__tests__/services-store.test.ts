import { describe, expect, it } from 'vitest';
import { CreateServiceRequestSchema } from '@homelobby/shared';
import { openDatabase, runMigrations, upsertUser } from '../db/index.js';
import {
  DuplicateServiceSlugError,
  createService,
  deleteService,
  getAdminServiceById,
  listAllAdminServices,
  listVisibleServicesForUser,
  updateService,
} from '../db/services.js';

describe('services store & migration 002', () => {
  it('migration 002 creates services table idempotently', () => {
    const db = openDatabase(':memory:');
    try {
      // Running migrations a second time must be a no-op without throwing
      expect(() => runMigrations(db)).not.toThrow();

      const tableRow = db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'services'",
        )
        .get();
      expect(tableRow?.name).toBe('services');

      const migrationRow = db
        .prepare<[number], { version: number; name: string }>(
          'SELECT version, name FROM schema_migrations WHERE version = ?',
        )
        .get(2);
      expect(migrationRow).toEqual({ version: 2, name: '002_services' });
    } finally {
      db.close();
    }
  });

  it('createService, getAdminServiceById, listAllAdminServices, updateService, and deleteService work end-to-end', () => {
    const db = openDatabase(':memory:');
    try {
      const input = CreateServiceRequestSchema.parse({
        slug: 'plex-media',
        name: 'Plex',
        description: 'Movies and TV',
        category: 'media',
        launchUrl: 'https://plex.example.com',
        healthProbeUrl: 'http://192.168.1.10:32400/identity',
        icon: 'tv',
        visibility: 'allowlist',
        allowedPlexUserIds: ['plex-1', 'plex-2', 'plex-1'],
        sortOrder: 10,
        enabled: true,
      });

      const created = createService(db, input);
      expect(created.id).toBeGreaterThan(0);
      expect(created.slug).toBe('plex-media');
      expect(created.healthProbeUrl).toBe('http://192.168.1.10:32400/identity');
      expect(created.allowedPlexUserIds).toEqual(['plex-1', 'plex-2']);
      expect(created.enabled).toBe(true);

      const fetched = getAdminServiceById(db, created.id);
      expect(fetched).toEqual(created);
      expect(getAdminServiceById(db, 99999)).toBeNull();

      const allAdmin = listAllAdminServices(db);
      expect(allAdmin).toHaveLength(1);
      expect(allAdmin[0]).toEqual(created);

      const updated = updateService(db, created.id, {
        name: 'Plex Home',
        healthProbeUrl: null,
        enabled: false,
        allowedPlexUserIds: ['plex-3', 'plex-3'],
      });
      expect(updated).not.toBeNull();
      expect(updated?.name).toBe('Plex Home');
      expect(updated?.healthProbeUrl).toBeNull();
      expect(updated?.enabled).toBe(false);
      expect(updated?.allowedPlexUserIds).toEqual(['plex-3']);
      expect(updated?.slug).toBe('plex-media');

      expect(updateService(db, 99999, { name: 'Missing' })).toBeNull();

      expect(deleteService(db, created.id)).toBe(true);
      expect(deleteService(db, created.id)).toBe(false);
      expect(getAdminServiceById(db, created.id)).toBeNull();
    } finally {
      db.close();
    }
  });

  it('createService and updateService throw DuplicateServiceSlugError on duplicate slug', () => {
    const db = openDatabase(':memory:');
    try {
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'overseerr',
          name: 'Overseerr',
          category: 'requests',
          launchUrl: 'https://requests.example.com',
        }),
      );

      expect(() =>
        createService(
          db,
          CreateServiceRequestSchema.parse({
            slug: 'overseerr',
            name: 'Overseerr 2',
            category: 'requests',
            launchUrl: 'https://requests2.example.com',
          }),
        ),
      ).toThrowError(DuplicateServiceSlugError);

      const second = createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'navidrome',
          name: 'Navidrome',
          category: 'music',
          launchUrl: 'https://music.example.com',
        }),
      );

      expect(() => updateService(db, second.id, { slug: 'overseerr' })).toThrowError(
        DuplicateServiceSlugError,
      );
    } finally {
      db.close();
    }
  });

  it('listVisibleServicesForUser enforces all_users, admin_only, allowlist, and enabled flags', () => {
    const db = openDatabase(':memory:');
    try {
      const admin = upsertUser(db, {
        plexUserId: 'admin-1',
        username: 'admin',
        email: 'admin@example.com',
        thumb: null,
        role: 'admin',
      });
      const allowedUser = upsertUser(db, {
        plexUserId: 'user-allowed',
        username: 'alice',
        email: 'alice@example.com',
        thumb: null,
        role: 'user',
      });
      const otherUser = upsertUser(db, {
        plexUserId: 'user-other',
        username: 'bob',
        email: 'bob@example.com',
        thumb: null,
        role: 'user',
      });

      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'public-svc',
          name: 'Public',
          category: 'media',
          launchUrl: 'https://public.example.com',
          visibility: 'all_users',
          enabled: true,
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'admin-svc',
          name: 'Admin Only',
          category: 'utilities',
          launchUrl: 'https://admin.example.com',
          visibility: 'admin_only',
          enabled: true,
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'allowlist-svc',
          name: 'Allowlist',
          category: 'books',
          launchUrl: 'https://books.example.com',
          visibility: 'allowlist',
          allowedPlexUserIds: ['user-allowed'],
          enabled: true,
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'disabled-svc',
          name: 'Disabled',
          category: 'other',
          launchUrl: 'https://disabled.example.com',
          visibility: 'all_users',
          enabled: false,
        }),
      );

      expect(listVisibleServicesForUser(db, admin).map((s) => s.slug)).toEqual([
        'public-svc',
        'admin-svc',
        'allowlist-svc',
      ]);
      expect(listVisibleServicesForUser(db, allowedUser).map((s) => s.slug)).toEqual([
        'public-svc',
        'allowlist-svc',
      ]);
      expect(listVisibleServicesForUser(db, otherUser).map((s) => s.slug)).toEqual([
        'public-svc',
      ]);
    } finally {
      db.close();
    }
  });

  it('listVisibleServicesForUser strips healthProbeUrl and allowedPlexUserIds from user DTOs', () => {
    const db = openDatabase(':memory:');
    try {
      const user = upsertUser(db, {
        plexUserId: 'user-1',
        username: 'alice',
        email: null,
        thumb: null,
        role: 'user',
      });

      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'audiobookshelf',
          name: 'Audiobookshelf',
          category: 'audiobooks',
          launchUrl: 'https://abs.example.com',
          healthProbeUrl: 'http://10.0.0.5:13378/ping',
          visibility: 'allowlist',
          allowedPlexUserIds: ['user-1'],
          enabled: true,
        }),
      );

      const visible = listVisibleServicesForUser(db, user);
      expect(visible).toHaveLength(1);
      const item = visible[0];
      expect(item).toBeDefined();
      expect('healthProbeUrl' in (item as object)).toBe(false);
      expect('allowedPlexUserIds' in (item as object)).toBe(false);
    } finally {
      db.close();
    }
  });

  it('listVisibleServicesForUser returns services ordered by sortOrder ascending then id', () => {
    const db = openDatabase(':memory:');
    try {
      const user = upsertUser(db, {
        plexUserId: 'user-1',
        username: 'alice',
        email: null,
        thumb: null,
        role: 'user',
      });

      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'third-by-sort',
          name: 'Third',
          category: 'other',
          launchUrl: 'https://third.example.com',
          sortOrder: 30,
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'first-by-sort',
          name: 'First',
          category: 'other',
          launchUrl: 'https://first.example.com',
          sortOrder: 10,
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'second-tie-b',
          name: 'Second B',
          category: 'other',
          launchUrl: 'https://secondb.example.com',
          sortOrder: 20,
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'second-tie-c',
          name: 'Second C',
          category: 'other',
          launchUrl: 'https://secondc.example.com',
          sortOrder: 20,
        }),
      );

      const slugs = listVisibleServicesForUser(db, user).map((s) => s.slug);
      expect(slugs).toEqual([
        'first-by-sort',
        'second-tie-b',
        'second-tie-c',
        'third-by-sort',
      ]);
    } finally {
      db.close();
    }
  });

  it('persists multiple categories, custom actionLabel, and extraLinks', () => {
    const db = openDatabase(':memory:');
    try {
      const created = createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'trackseerr',
          name: 'TrackSeerr',
          description: 'Music discovery and requests',
          categories: ['music', 'requests', 'music'],
          launchUrl: 'https://trackseerr.example.com',
          actionLabel: 'Open App',
          extraLinks: [
            { label: 'Get Plexamp', url: 'https://www.plex.tv/plexamp/' },
            { label: 'Docs', url: 'https://docs.example.com' },
          ],
        }),
      );

      expect(created.category).toBe('music');
      expect(created.categories).toEqual(['music', 'requests']);
      expect(created.actionLabel).toBe('Open App');
      expect(created.extraLinks).toEqual([
        { label: 'Get Plexamp', url: 'https://www.plex.tv/plexamp/' },
        { label: 'Docs', url: 'https://docs.example.com' },
      ]);

      const updated = updateService(db, created.id, {
        categories: ['requests', 'music'],
        actionLabel: 'Get the App',
        extraLinks: [],
      });

      expect(updated?.category).toBe('requests');
      expect(updated?.categories).toEqual(['requests', 'music']);
      expect(updated?.actionLabel).toBe('Get the App');
      expect(updated?.extraLinks).toEqual([]);
    } finally {
      db.close();
    }
  });
});
