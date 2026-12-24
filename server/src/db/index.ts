import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import {
  DEFAULT_USER_PREFERENCES,
  DiscoverLayoutRowPrefSchema,
  UserPreferencesSchema,
  type AuthUser,
  type DiscoverLayoutRowPref,
  type UserPreferences,
  type UserRole,
} from '@homelobby/shared';
import { warnCorruptValue } from './corruptData.js';

interface Migration {
  readonly version: number;
  readonly name: string;
  readonly up: (db: Database.Database) => void;
  /** Run with `PRAGMA foreign_keys = OFF` (outside the transaction) for table rebuilds. */
  readonly foreignKeysOff?: boolean;
}

interface UserRow {
  readonly id: number;
  readonly plex_user_id: string | null;
  readonly auth_provider: string;
  readonly username: string;
  readonly email: string | null;
  readonly email_verified: number;
  readonly thumb: string | null;
  readonly role: UserRole;
  readonly subject: string | null;
}

/**
 * SQL scalar expression (for a `users` row aliased `u`) yielding the user's stable subject
 * `"<provider>:<externalId>"`. The value is stored once, at account creation, from the primary
 * identity (migration 45 backfills older rows) and is never recomputed.
 */
export const USER_SUBJECT_SQL = 'u.subject';

/**
 * Picks a username no other user (case-insensitively) holds. A taken name becomes
 * `<name>-<provider>`, then `<name>-<provider>-2`, `-3` and so on. `excludeUserId` is the user
 * being renamed (their own current name never counts as taken); pass 0 for a new user.
 */
export function pickUniqueUsername(
  db: Database.Database,
  desired: string,
  provider: string,
  excludeUserId: number,
): string {
  const taken = db.prepare<[string, number]>(
    'SELECT 1 FROM users WHERE lower(username) = lower(?) AND id != ? LIMIT 1',
  );
  const base = desired.length > 0 ? desired : provider;
  if (!taken.get(base, excludeUserId)) {
    return base;
  }
  const suffixed = `${base}-${provider}`;
  if (!taken.get(suffixed, excludeUserId)) {
    return suffixed;
  }
  for (let n = 2; ; n += 1) {
    const candidate = `${suffixed}-${n}`;
    if (!taken.get(candidate, excludeUserId)) {
      return candidate;
    }
  }
}

const SUBJECT_PROVIDER_PATTERN = /^[a-z][a-z0-9-]*$/;
const SUBJECT_EXTERNAL_ID_MAX = 200;

/** Builds a provider-qualified subject key; throws on a malformed provider or external id. */
export function subjectFor(provider: string, externalId: string): string {
  if (!SUBJECT_PROVIDER_PATTERN.test(provider)) {
    throw new Error('Invalid subject provider');
  }
  if (externalId.length < 1 || externalId.length > SUBJECT_EXTERNAL_ID_MAX) {
    throw new Error('Invalid subject external id');
  }
  return `${provider}:${externalId}`;
}

/** Splits a subject at the first colon; null when malformed. */
export function parseSubject(subject: string): { provider: string; externalId: string } | null {
  const idx = subject.indexOf(':');
  if (idx < 1) return null;
  const provider = subject.slice(0, idx);
  const externalId = subject.slice(idx + 1);
  if (!SUBJECT_PROVIDER_PATTERN.test(provider)) return null;
  if (externalId.length < 1 || externalId.length > SUBJECT_EXTERNAL_ID_MAX) return null;
  return { provider, externalId };
}

export interface UpsertUserInput {
  readonly plexUserId: string;
  readonly username: string;
  readonly email: string | null;
  readonly thumb: string | null;
  readonly role: UserRole;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: '001_users_and_sessions',
    up: (db) => {
      db.exec(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plex_user_id TEXT NOT NULL UNIQUE,
          username TEXT NOT NULL,
          email TEXT,
          thumb TEXT,
          role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          last_login_at TEXT
        );

        CREATE TABLE sessions (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          csrf_token TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          user_agent TEXT,
          ip_address TEXT
        );

        CREATE INDEX idx_sessions_user_id ON sessions(user_id);
        CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);
      `);
    },
  },
  {
    version: 2,
    name: '002_services',
    up: (db) => {
      db.exec(`
        CREATE TABLE services (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          slug TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL,
          launch_url TEXT NOT NULL,
          health_probe_url TEXT,
          icon TEXT NOT NULL DEFAULT 'globe',
          visibility TEXT NOT NULL DEFAULT 'all_users' CHECK (visibility IN ('all_users', 'admin_only', 'allowlist')),
          allowed_plex_user_ids TEXT NOT NULL DEFAULT '[]',
          sort_order INTEGER NOT NULL DEFAULT 100,
          enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX idx_services_enabled_sort ON services(enabled, sort_order, id);
      `);
    },
  },
  {
    version: 3,
    name: '003_upgrades_and_donations',
    up: (db) => {
      db.exec(`
        CREATE TABLE upgrade_goals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          target_cents INTEGER NOT NULL CHECK (target_cents > 0),
          current_cents INTEGER NOT NULL DEFAULT 0 CHECK (current_cents >= 0),
          status TEXT NOT NULL DEFAULT 'funding' CHECK (status IN ('planned', 'funding', 'ordered', 'installed')),
          priority INTEGER NOT NULL DEFAULT 100,
          completed_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE donation_links (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          label TEXT NOT NULL,
          provider TEXT NOT NULL DEFAULT 'other',
          url TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 100,
          enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX idx_upgrade_goals_priority ON upgrade_goals(priority, id);
        CREATE INDEX idx_donation_links_sort ON donation_links(enabled, sort_order, id);
      `);
    },
  },
  {
    version: 4,
    name: '004_service_categories_and_links',
    up: (db) => {
      db.exec(`
        ALTER TABLE services ADD COLUMN categories TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE services ADD COLUMN action_label TEXT NOT NULL DEFAULT 'Open';
        ALTER TABLE services ADD COLUMN extra_links TEXT NOT NULL DEFAULT '[]';
        UPDATE services SET categories = json_array(category) WHERE categories = '[]';
      `);
    },
  },
  {
    version: 5,
    name: '005_book_user_activity',
    up: (db) => {
      db.exec(`
        CREATE TABLE book_bookmarks (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          book_id INTEGER NOT NULL,
          title TEXT NOT NULL,
          authors TEXT NOT NULL DEFAULT '[]',
          has_cover INTEGER NOT NULL DEFAULT 0 CHECK (has_cover IN (0, 1)),
          formats TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          PRIMARY KEY (user_id, book_id)
        );

        CREATE TABLE book_downloads (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          book_id INTEGER NOT NULL,
          title TEXT NOT NULL,
          authors TEXT NOT NULL DEFAULT '[]',
          format TEXT NOT NULL,
          downloaded_at TEXT NOT NULL
        );

        CREATE INDEX idx_book_bookmarks_user_created ON book_bookmarks(user_id, created_at DESC);
        CREATE INDEX idx_book_downloads_user_time ON book_downloads(user_id, downloaded_at DESC, id DESC);
      `);
    },
  },
  {
    version: 6,
    name: '006_book_requests',
    up: (db) => {
      db.exec(`
        CREATE TABLE book_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('ebook', 'audiobook')),
          external_id TEXT,
          title TEXT NOT NULL,
          authors TEXT NOT NULL DEFAULT '[]',
          publish_year INTEGER,
          isbn TEXT,
          cover_url TEXT,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'available', 'rejected')),
          note TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX idx_book_requests_status_created ON book_requests(status, created_at DESC, id DESC);
        CREATE INDEX idx_book_requests_user_created ON book_requests(user_id, created_at DESC, id DESC);
      `);
    },
  },
  {
    version: 7,
    name: '007_ereader_devices',
    up: (db) => {
      db.exec(`
        CREATE TABLE user_ereader_devices (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          label TEXT NOT NULL,
          email TEXT NOT NULL,
          is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
          created_at TEXT NOT NULL
        );

        CREATE INDEX idx_user_ereader_devices_user ON user_ereader_devices(user_id, is_default DESC, id ASC);
      `);
    },
  },
  {
    version: 8,
    name: '008_user_discover_layout',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_discover_layout (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          layout_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 9,
    name: '009_media_issues',
    up: (db) => {
      db.exec(`
        CREATE TABLE media_issues (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          domain TEXT NOT NULL CHECK (domain IN ('book', 'audiobook')),
          media_id TEXT,
          title TEXT NOT NULL,
          author TEXT,
          issue_type TEXT NOT NULL,
          message TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
          admin_note TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX idx_media_issues_user ON media_issues(user_id, created_at DESC);
        CREATE INDEX idx_media_issues_status ON media_issues(status, created_at DESC);
      `);
    },
  },
  {
    version: 10,
    name: '010_user_preferences',
    up: (db) => {
      db.exec(`
        CREATE TABLE user_preferences (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          prefs_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 11,
    name: '011_book_requests_library_checked',
    up: (db) => {
      db.exec('ALTER TABLE book_requests ADD COLUMN library_checked_at TEXT;');
    },
  },
  {
    version: 12,
    name: '012_local_request_ledger',
    up: (db) => {
      db.exec(`
        CREATE TABLE local_request_ledger (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          integration TEXT NOT NULL,
          kind TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX idx_local_request_ledger_window
          ON local_request_ledger(user_id, integration, kind, created_at);
      `);
    },
  },
  {
    version: 13,
    name: '013_user_notifications',
    up: (db) => {
      db.exec(`
        CREATE TABLE user_notifications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          source TEXT NOT NULL,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          link TEXT,
          dedupe_key TEXT,
          created_at TEXT NOT NULL,
          read_at TEXT
        );
        CREATE UNIQUE INDEX idx_user_notifications_dedupe
          ON user_notifications(user_id, source, dedupe_key)
          WHERE dedupe_key IS NOT NULL;
        CREATE INDEX idx_user_notifications_user_created
          ON user_notifications(user_id, created_at);
      `);
    },
  },
  {
    version: 14,
    name: '014_external_identities',
    up: (db) => {
      db.exec(`
        CREATE TABLE external_identities (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          integration TEXT NOT NULL,
          external_id TEXT NOT NULL,
          username TEXT,
          email TEXT,
          updated_at TEXT NOT NULL,
          UNIQUE (integration, external_id),
          UNIQUE (user_id, integration)
        );
        CREATE INDEX idx_external_identities_username
          ON external_identities(integration, lower(username));
        CREATE INDEX idx_external_identities_email
          ON external_identities(integration, lower(email));
      `);
    },
  },
  {
    version: 15,
    name: '015_request_status_snapshots',
    up: (db) => {
      db.exec(`
        CREATE TABLE request_status_snapshots (
          source TEXT NOT NULL,
          external_id TEXT NOT NULL,
          user_id INTEGER,
          status TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (source, external_id)
        );
      `);
    },
  },
  {
    version: 16,
    name: '016_user_webhooks',
    up: (db) => {
      db.exec(`
        CREATE TABLE user_webhooks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          label TEXT NOT NULL,
          format TEXT NOT NULL CHECK (format IN ('discord','slack','ntfy','json')),
          url TEXT NOT NULL,
          created_at TEXT NOT NULL,
          last_status TEXT,
          last_error_at TEXT,
          failure_count INTEGER NOT NULL DEFAULT 0,
          disabled_at TEXT
        );
        CREATE INDEX idx_user_webhooks_user ON user_webhooks(user_id);
      `);
    },
  },
  {
    version: 17,
    name: '017_watcher_identity_hardening',
    up: (db) => {
      db.exec(`
        ALTER TABLE external_identities
          ADD COLUMN source TEXT NOT NULL DEFAULT 'linker'
          CHECK (source IN ('linker','signin','fallback'));
        ALTER TABLE request_status_snapshots
          ADD COLUMN transition_seq INTEGER NOT NULL DEFAULT 0;
      `);
    },
  },
  {
    version: 18,
    name: '018_onboarding',
    up: (db) => {
      db.exec(`
        CREATE TABLE service_onboarding (
          template_id TEXT PRIMARY KEY,
          enabled INTEGER NULL CHECK (enabled IN (0, 1)),
          title_override TEXT NULL,
          body_override TEXT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE user_onboarding_dismissals (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          template_id TEXT NOT NULL,
          dismissed_at TEXT NOT NULL,
          PRIMARY KEY (user_id, template_id)
        );
      `);
    },
  },
  {
    version: 19,
    name: '019_library_title_index',
    up: (db) => {
      db.exec(`
        CREATE TABLE library_title_index (
          source_id TEXT NOT NULL,
          format TEXT NOT NULL,
          external_id TEXT NOT NULL,
          norm_title TEXT NOT NULL,
          norm_author TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (source_id, external_id)
        );
        CREATE INDEX idx_library_title_index_norm_title ON library_title_index (norm_title);
        CREATE TABLE library_index_state (
          source_id TEXT PRIMARY KEY,
          format TEXT NOT NULL,
          indexed_at TEXT NOT NULL,
          item_count INTEGER NOT NULL
        );
      `);
    },
  },
  {
    version: 20,
    name: '020_book_request_available_notified',
    up: (db) => {
      db.exec(`
        ALTER TABLE book_requests ADD COLUMN available_notified_at TEXT NULL;
        UPDATE book_requests SET available_notified_at = updated_at WHERE status = 'available';
      `);
    },
  },
  {
    version: 21,
    name: '021_plex_identity_signin_source',
    up: (db) => {
      // Only Plex sign-in writes `plex` identities, so those rows (backfilled as 'linker' by 017) are sign-in rows.
      db.exec(`UPDATE external_identities SET source = 'signin' WHERE integration = 'plex' AND source = 'linker';`);
    },
  },
  {
    version: 22,
    name: '022_app_theme',
    up: (db) => {
      db.exec(`
        CREATE TABLE app_theme (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          colors_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 23,
    name: '023_app_settings',
    up: (db) => {
      db.exec(`
        CREATE TABLE app_settings (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 24,
    name: '024_user_feature_denials',
    up: (db) => {
      db.exec(`
        CREATE TABLE user_feature_denials (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          feature_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, feature_id)
        );
        CREATE INDEX idx_user_feature_denials_user_id ON user_feature_denials(user_id);
      `);
    },
  },
  {
    version: 25,
    name: '025_saved_items',
    up: (db) => {
      db.exec(`
        CREATE TABLE saved_items (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          item_id TEXT NOT NULL,
          title TEXT NOT NULL,
          authors TEXT NOT NULL DEFAULT '[]',
          cover_url TEXT,
          created_at TEXT NOT NULL,
          PRIMARY KEY (user_id, kind, item_id)
        );
        CREATE INDEX idx_saved_items_user_created ON saved_items(user_id, created_at DESC);
      `);
    },
  },
  {
    version: 26,
    name: '026_library_genre_index',
    up: (db) => {
      db.exec(`
        CREATE TABLE library_genre_index (
          source_id TEXT NOT NULL,
          format TEXT NOT NULL,
          genre TEXT NOT NULL,
          external_id TEXT NOT NULL,
          title TEXT NOT NULL,
          authors TEXT NOT NULL DEFAULT '[]',
          cover_url TEXT,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (source_id, genre, external_id)
        );
        CREATE INDEX idx_library_genre_index_genre ON library_genre_index (genre);
      `);
    },
  },
  {
    version: 27,
    name: '027_user_feature_denials_identity',
    up: (db) => {
      db.exec(`
        CREATE TABLE user_feature_denials_new (
          plex_user_id TEXT NOT NULL,
          feature_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (plex_user_id, feature_id)
        );
        INSERT INTO user_feature_denials_new (plex_user_id, feature_id, created_at, updated_at)
          SELECT u.plex_user_id, d.feature_id, d.created_at, d.updated_at
          FROM user_feature_denials d JOIN users u ON u.id = d.user_id;
        DROP TABLE user_feature_denials;
        ALTER TABLE user_feature_denials_new RENAME TO user_feature_denials;
        CREATE INDEX idx_user_feature_denials_plex_user_id ON user_feature_denials(plex_user_id);
      `);
    },
  },
  {
    version: 28,
    name: '028_library_series_index',
    up: (db) => {
      db.exec(`
        CREATE TABLE library_series_index (
          source_id TEXT NOT NULL,
          external_id TEXT NOT NULL,
          series_name TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (source_id, external_id)
        );
      `);
    },
  },
  {
    version: 29,
    name: '029_library_series_position',
    up: (db) => {
      db.exec(`
        ALTER TABLE library_series_index ADD COLUMN series_position INTEGER;
      `);
    },
  },
  {
    version: 30,
    name: '030_onboarding_custom',
    up: (db) => {
      db.exec(`
        ALTER TABLE service_onboarding ADD COLUMN action_label_override TEXT NULL;
        ALTER TABLE service_onboarding ADD COLUMN action_override TEXT NULL;
        ALTER TABLE service_onboarding ADD COLUMN extra_links_override TEXT NULL;
        CREATE TABLE service_onboarding_custom (
          template_id TEXT PRIMARY KEY,
          service_slug TEXT NOT NULL,
          placements TEXT NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          action_label TEXT NOT NULL,
          action TEXT NOT NULL,
          extra_links TEXT NOT NULL DEFAULT '[]',
          enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 31,
    name: '031_auth_identities',
    foreignKeysOff: true,
    up: (db) => {
      db.exec(`
        CREATE TABLE users_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plex_user_id TEXT UNIQUE,
          username TEXT NOT NULL,
          email TEXT,
          thumb TEXT,
          role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          last_login_at TEXT,
          auth_provider TEXT NOT NULL DEFAULT 'plex'
        );
        INSERT INTO users_new (id, plex_user_id, username, email, thumb, role, created_at, updated_at, last_login_at)
          SELECT id, plex_user_id, username, email, thumb, role, created_at, updated_at, last_login_at FROM users;
        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;

        CREATE TABLE user_auth_identities (
          provider TEXT NOT NULL,
          external_id TEXT NOT NULL,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          email TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (provider, external_id)
        );
        CREATE INDEX idx_user_auth_identities_user_id ON user_auth_identities(user_id);
        INSERT INTO user_auth_identities (provider, external_id, user_id, email, created_at, updated_at)
          SELECT 'plex', plex_user_id, id, email, created_at, updated_at FROM users WHERE plex_user_id IS NOT NULL;
      `);
    },
  },
  {
    version: 32,
    name: '032_library_title_index_title',
    up: (db) => {
      db.exec(`
        ALTER TABLE library_title_index ADD COLUMN title TEXT;
      `);
    },
  },
  {
    version: 33,
    name: '033_feature_denials_subject',
    up: (db) => {
      db.exec(`
        CREATE TABLE user_feature_denials_new (
          subject TEXT NOT NULL,
          feature_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (subject, feature_id)
        );
        INSERT INTO user_feature_denials_new (subject, feature_id, created_at, updated_at)
          SELECT 'plex:' || plex_user_id, feature_id, created_at, updated_at FROM user_feature_denials;
        DROP TABLE user_feature_denials;
        ALTER TABLE user_feature_denials_new RENAME TO user_feature_denials;
        CREATE INDEX idx_user_feature_denials_subject ON user_feature_denials(subject);
      `);
    },
  },
  {
    version: 34,
    name: '034_library_item_records',
    up: (db) => {
      db.exec(`
        CREATE TABLE library_item_records (
          source_id TEXT NOT NULL,
          external_id TEXT NOT NULL,
          format TEXT NOT NULL,
          record TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (source_id, external_id)
        );
      `);
    },
  },
  {
    version: 35,
    name: '035_services_app_links',
    up: (db) => {
      db.exec(`
        ALTER TABLE services ADD COLUMN app_links TEXT NOT NULL DEFAULT '[]';
      `);
    },
  },
  {
    version: 36,
    name: '036_announcements',
    up: (db) => {
      db.exec(`
        CREATE TABLE announcements (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
          title TEXT NOT NULL,
          body TEXT NOT NULL DEFAULT '',
          starts_at TEXT,
          ends_at TEXT,
          dismissible INTEGER NOT NULL DEFAULT 1,
          created_by INTEGER,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE announcement_dismissals (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          PRIMARY KEY (user_id, announcement_id)
        );
      `);
    },
  },
  {
    version: 37,
    name: '037_book_request_fulfilment',
    up: (db) => {
      db.exec(`
        ALTER TABLE book_requests ADD COLUMN fulfilment_backend TEXT;
        ALTER TABLE book_requests ADD COLUMN fulfilment_ref TEXT;
        CREATE INDEX idx_book_requests_fulfilment ON book_requests(fulfilment_backend, status);
      `);
    },
  },
  {
    version: 38,
    name: '038_auth_provider_settings',
    up: (db) => {
      db.exec(`
        CREATE TABLE auth_provider_settings (
          provider_id TEXT PRIMARY KEY,
          enabled INTEGER NOT NULL DEFAULT 0,
          config TEXT NOT NULL DEFAULT '{}',
          secret TEXT,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 41,
    name: '041_user_totp',
    up: (db) => {
      db.exec(`
        CREATE TABLE user_totp (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          secret_enc TEXT NOT NULL,
          enabled_at TEXT,
          last_used_step INTEGER,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE user_recovery_codes (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          code_hash TEXT NOT NULL,
          used_at TEXT,
          PRIMARY KEY (user_id, code_hash)
        );
      `);
    },
  },
  {
    version: 44,
    name: '044_library_external_refs',
    up: (db) => {
      db.exec(`
        CREATE TABLE library_external_refs (
          source_id TEXT NOT NULL,
          external_id TEXT NOT NULL,
          scheme TEXT NOT NULL,
          value TEXT NOT NULL,
          PRIMARY KEY (source_id, external_id, scheme, value)
        );
        CREATE INDEX idx_library_external_refs_lookup ON library_external_refs (scheme, value);
      `);
    },
  },
  {
    version: 45,
    name: '045_identity_hardening',
    up: (db) => {
      db.exec(`
        ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE users ADD COLUMN subject TEXT;
        ALTER TABLE user_auth_identities ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
        -- plex.tv account emails are verified; other providers are treated as unverified until their next sign-in.
        UPDATE user_auth_identities SET email_verified = 1 WHERE provider = 'plex' AND email IS NOT NULL;
        UPDATE users SET email_verified = 1 WHERE auth_provider = 'plex' AND email IS NOT NULL;
        UPDATE users SET subject = (
          SELECT users.auth_provider || ':' || MIN(i.external_id)
          FROM user_auth_identities i
          WHERE i.user_id = users.id AND i.provider = users.auth_provider
        );
      `);
      const rows = db
        .prepare<[], { readonly id: number; readonly username: string; readonly auth_provider: string }>(
          'SELECT id, username, auth_provider FROM users ORDER BY id ASC',
        )
        .all();
      const seen = new Set<string>();
      const rename = db.prepare<[string, number]>('UPDATE users SET username = ? WHERE id = ?');
      for (const row of rows) {
        const key = row.username.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          continue;
        }
        let n = 1;
        let candidate = `${row.username}-${row.auth_provider}`;
        while (seen.has(candidate.toLowerCase())) {
          n += 1;
          candidate = `${row.username}-${row.auth_provider}-${n}`;
        }
        seen.add(candidate.toLowerCase());
        rename.run(candidate, row.id);
      }
      db.exec(`
        CREATE UNIQUE INDEX idx_users_username_lower ON users(lower(username));
        CREATE UNIQUE INDEX idx_users_subject ON users(subject);
      `);
    },
  },
  {
    version: 46,
    name: '046_service_allowed_subjects',
    up: (db) => {
      db.exec(`ALTER TABLE services ADD COLUMN allowed_subjects TEXT NOT NULL DEFAULT '[]';`);
      // The legacy column (Plex user ids) is read only here; allowlists are keyed by provider subject now.
      const rows = db
        .prepare<[], { readonly id: number; readonly allowed_plex_user_ids: string }>(
          'SELECT id, allowed_plex_user_ids FROM services',
        )
        .all();
      const write = db.prepare<[string, number]>('UPDATE services SET allowed_subjects = ? WHERE id = ?');
      for (const row of rows) {
        let ids: unknown;
        try {
          ids = JSON.parse(row.allowed_plex_user_ids);
        } catch (err) {
          console.warn('[migration 046] unreadable allowed_plex_user_ids; allowlist left empty', {
            serviceId: row.id,
            reason: err instanceof Error ? err.name : 'parse_error',
          });
          continue;
        }
        if (!Array.isArray(ids)) {
          continue;
        }
        const subjects = Array.from(
          new Set(
            ids
              .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
              .map((id) => `plex:${id.trim()}`),
          ),
        );
        if (subjects.length > 0) {
          write.run(JSON.stringify(subjects), row.id);
        }
      }
    },
  },
  {
    // Version 50 is reserved for the first-admin bootstrap; 47-49 belong to parallel feature branches.
    version: 50,
    name: '050_admin_bootstrap',
    up: (db) => {
      db.exec('ALTER TABLE users ADD COLUMN admin_bootstrap INTEGER NOT NULL DEFAULT 0;');
    },
  },
  {
    // 51-54 are reserved by parallel feature branches.
    version: 55,
    name: '055_library_series_lookups',
    up: (db) => {
      db.exec(`
        CREATE TABLE library_series_lookups (
          source_id TEXT NOT NULL,
          external_id TEXT NOT NULL,
          title_key TEXT NOT NULL,
          outcome TEXT NOT NULL,
          series_name TEXT,
          series_position INTEGER,
          looked_up_at TEXT NOT NULL,
          PRIMARY KEY (source_id, external_id)
        );
      `);
    },
  },
  {
    version: 56,
    name: '056_service_launch_link_visibility',
    up: (db) => {
      db.exec("ALTER TABLE services ADD COLUMN launch_link_visibility TEXT NOT NULL DEFAULT 'auto';");
    },
  },
];

function mapUserRow(row: UserRow): AuthUser {
  return {
    id: row.id,
    plexUserId: row.plex_user_id,
    authProvider: row.auth_provider,
    username: row.username,
    email: row.email,
    emailVerified: row.email_verified === 1,
    thumb: row.thumb,
    role: row.role,
    subject: row.subject,
  };
}

export function openDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  runMigrations(db);
  return db;
}

export function runMigrations(db: Database.Database): void {
  runMigrationsUpTo(db, Number.POSITIVE_INFINITY);
}

/** Test seam: apply migrations with `version <= maxVersion`. */
export function runMigrationsUpTo(db: Database.Database, maxVersion: number): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const hasMigrationStmt = db.prepare<[number], { version: number }>(
    'SELECT version FROM schema_migrations WHERE version = ?',
  );
  const recordMigrationStmt = db.prepare<[number, string, string]>(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
  );

  for (const migration of MIGRATIONS) {
    if (migration.version > maxVersion) {
      continue;
    }
    const existing = hasMigrationStmt.get(migration.version);
    if (existing) {
      continue;
    }

    const applyMigration = db.transaction(() => {
      migration.up(db);
      recordMigrationStmt.run(migration.version, migration.name, new Date().toISOString());
      if (migration.foreignKeysOff) {
        const violations = db.pragma('foreign_key_check') as unknown[];
        if (violations.length > 0) {
          throw new Error(`Migration ${migration.name} left foreign key violations`);
        }
      }
    });

    if (migration.foreignKeysOff) {
      // PRAGMA foreign_keys is a no-op inside a transaction, so toggle it around the transaction.
      db.pragma('foreign_keys = OFF');
      try {
        applyMigration();
      } finally {
        db.pragma('foreign_keys = ON');
      }
    } else {
      applyMigration();
    }
  }
}

/**
 * Creates or refreshes a Plex-primary user. A thin wrapper over {@link resolveIdentityUser} so every
 * sign-in shares one identity path (plex.tv account emails count as verified).
 */
export function upsertUser(db: Database.Database, input: UpsertUserInput): AuthUser {
  const result = resolveIdentityUser(
    db,
    {
      provider: 'plex',
      externalId: input.plexUserId,
      username: input.username,
      email: input.email,
      emailVerified: input.email !== null,
      thumb: input.thumb,
      role: input.role,
    },
    { matchByVerifiedEmail: false, autoRegister: true },
  );
  if (result.status !== 'ok') {
    throw new Error('Failed to upsert user');
  }
  const user = getUserById(db, result.userId);
  if (!user) {
    throw new Error('Failed to upsert user');
  }
  return user;
}

export interface ProviderIdentityInput {
  readonly provider: string;
  readonly externalId: string;
  readonly username: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly thumb: string | null;
  readonly role: UserRole;
}

export interface IdentitySignInPolicy {
  readonly matchByVerifiedEmail: boolean;
  readonly autoRegister: boolean;
}

export type IdentitySignInResult =
  | { readonly status: 'ok'; readonly userId: number; readonly linked: 'existing' | 'email' | 'created' }
  | { readonly status: 'not_registered' };

export type IdentityPreviewResult =
  | { readonly status: 'ok'; readonly userId: number; readonly linked: 'existing' | 'email' }
  | { readonly status: 'will_create'; readonly linked: 'created' }
  | { readonly status: 'not_registered' };

const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]*$/;
const MAX_EXTERNAL_ID_LENGTH = 200;

function assertValidProviderIdentity(identity: ProviderIdentityInput): void {
  if (
    !PROVIDER_ID_PATTERN.test(identity.provider) ||
    identity.externalId.length === 0 ||
    identity.externalId.length > MAX_EXTERNAL_ID_LENGTH
  ) {
    throw new Error('Invalid provider identity');
  }
}

/**
 * Read-only counterpart to {@link resolveIdentityUser}: computes the matching decision without
 * linking an identity or creating a user, so callers can defer writes until a second factor passes.
 */
export function previewIdentityUser(
  db: Database.Database,
  identity: ProviderIdentityInput,
  policy: IdentitySignInPolicy,
): IdentityPreviewResult {
  assertValidProviderIdentity(identity);

  const existing = db
    .prepare<[string, string], { readonly user_id: number }>(
      'SELECT user_id FROM user_auth_identities WHERE provider = ? AND external_id = ?',
    )
    .get(identity.provider, identity.externalId);
  if (existing) {
    return { status: 'ok', userId: existing.user_id, linked: 'existing' };
  }

  const emailVerified = identity.email !== null && identity.emailVerified ? 1 : 0;
  if (policy.matchByVerifiedEmail && emailVerified === 1 && identity.email) {
    const matches = db
      .prepare<[string, string], { readonly id: number }>(
        `SELECT u.id FROM users u
         WHERE lower(u.email) = lower(?) AND u.email_verified = 1
           AND NOT EXISTS (SELECT 1 FROM user_auth_identities i WHERE i.user_id = u.id AND i.provider = ?)
         LIMIT 2`,
      )
      .all(identity.email, identity.provider);
    const [match] = matches;
    if (matches.length === 1 && match) {
      return { status: 'ok', userId: match.id, linked: 'email' };
    }
  }

  if (policy.autoRegister) {
    return { status: 'will_create', linked: 'created' };
  }

  return { status: 'not_registered' };
}

/**
 * Resolve (and link or create) the local user for a provider identity, in one transaction.
 * Order: existing identity, then single verified-email match, then auto-register, else not_registered.
 */
export function resolveIdentityUser(
  db: Database.Database,
  identity: ProviderIdentityInput,
  policy: IdentitySignInPolicy,
  now: Date = new Date(),
): IdentitySignInResult {
  assertValidProviderIdentity(identity);

  const ts = now.toISOString();
  const emailVerified = identity.email !== null && identity.emailVerified ? 1 : 0;
  const run = db.transaction((): IdentitySignInResult => {
    // A Plex identity also fills users.plex_user_id (when still empty) so Plex-backed integrations work.
    const adoptPlexId = (userId: number): void => {
      if (identity.provider !== 'plex') return;
      db.prepare<[string, number, string]>(
        `UPDATE users SET plex_user_id = ? WHERE id = ? AND plex_user_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM users WHERE plex_user_id = ?)`,
      ).run(identity.externalId, userId, identity.externalId);
    };

    const existing = db
      .prepare<[string, string], { readonly user_id: number }>(
        'SELECT user_id FROM user_auth_identities WHERE provider = ? AND external_id = ?',
      )
      .get(identity.provider, identity.externalId);
    if (existing) {
      const owner = db
        .prepare<[number], { readonly auth_provider: string; readonly username: string }>(
          'SELECT auth_provider, username FROM users WHERE id = ?',
        )
        .get(existing.user_id);
      if (owner?.auth_provider === identity.provider) {
        // The account's primary provider owns role and profile. A rename that would collide is skipped.
        let username = owner.username;
        if (identity.username !== owner.username) {
          const clash = db
            .prepare<[string, number], { readonly id: number }>(
              'SELECT id FROM users WHERE lower(username) = lower(?) AND id != ? LIMIT 1',
            )
            .get(identity.username, existing.user_id);
          if (clash) {
            console.warn(
              JSON.stringify({
                level: 'warn',
                msg: 'Skipped username update: name already belongs to another user',
                userId: existing.user_id,
                provider: identity.provider,
              }),
            );
          } else if (identity.username.length > 0) {
            username = identity.username;
          }
        }
        // A bootstrap admin (first sign-in on an install no provider can grant admin on) is sticky: the
        // provider's role never demotes it. No in-app action demotes users today; if one is added it
        // must also clear admin_bootstrap.
        db.prepare<[string, string | null, number, string | null, UserRole, string, string, number]>(
          `UPDATE users SET username = ?, email = ?, email_verified = ?, thumb = ?,
             role = CASE WHEN admin_bootstrap = 1 THEN 'admin' ELSE ? END, updated_at = ?, last_login_at = ?
           WHERE id = ?`,
        ).run(username, identity.email, emailVerified, identity.thumb, identity.role, ts, ts, existing.user_id);
      } else {
        // A secondary identity (linked by email) must not change role or profile.
        db.prepare<[string, number]>('UPDATE users SET last_login_at = ? WHERE id = ?').run(ts, existing.user_id);
      }
      db.prepare<[string | null, number, string, string, string]>(
        'UPDATE user_auth_identities SET email = ?, email_verified = ?, updated_at = ? WHERE provider = ? AND external_id = ?',
      ).run(identity.email, emailVerified, ts, identity.provider, identity.externalId);
      adoptPlexId(existing.user_id);
      return { status: 'ok', userId: existing.user_id, linked: 'existing' };
    }

    const insertIdentity = (userId: number): void => {
      db.prepare<[string, string, number, string | null, number, string, string]>(
        `INSERT INTO user_auth_identities (provider, external_id, user_id, email, email_verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(identity.provider, identity.externalId, userId, identity.email, emailVerified, ts, ts);
    };

    if (policy.matchByVerifiedEmail && emailVerified === 1 && identity.email) {
      // Only an account whose own email is verified can be a link target, and never one that already
      // has an identity from this provider (a second IdP account must not take it over).
      const matches = db
        .prepare<[string, string], { readonly id: number }>(
          `SELECT u.id FROM users u
           WHERE lower(u.email) = lower(?) AND u.email_verified = 1
             AND NOT EXISTS (SELECT 1 FROM user_auth_identities i WHERE i.user_id = u.id AND i.provider = ?)
           LIMIT 2`,
        )
        .all(identity.email, identity.provider);
      const [match] = matches;
      if (matches.length === 1 && match) {
        insertIdentity(match.id);
        adoptPlexId(match.id);
        db.prepare<[string, number]>('UPDATE users SET last_login_at = ? WHERE id = ?').run(ts, match.id);
        return { status: 'ok', userId: match.id, linked: 'email' };
      }
    }

    if (policy.autoRegister) {
      const plexUserId = identity.provider === 'plex' ? identity.externalId : null;
      const username = pickUniqueUsername(db, identity.username, identity.provider, 0);
      const subject = subjectFor(identity.provider, identity.externalId);
      const created = db
        .prepare<[string | null, string, string | null, number, string | null, UserRole, string, string, string, string, string], { readonly id: number }>(
          `INSERT INTO users (plex_user_id, username, email, email_verified, thumb, role, created_at, updated_at, last_login_at, auth_provider, subject)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           RETURNING id`,
        )
        .get(plexUserId, username, identity.email, emailVerified, identity.thumb, identity.role, ts, ts, ts, identity.provider, subject);
      if (!created) {
        throw new Error('Failed to create user');
      }
      insertIdentity(created.id);
      return { status: 'ok', userId: created.id, linked: 'created' };
    }

    return { status: 'not_registered' };
  });

  return run();
}

/** True when at least one local user has the admin role. */
export function hasAdminUser(db: Database.Database): boolean {
  return db.prepare<[], { readonly found: number }>("SELECT 1 AS found FROM users WHERE role = 'admin' LIMIT 1").get() !== undefined;
}

/**
 * Promote a user to a sticky admin only while no admin exists. A single conditional UPDATE, so two
 * concurrent first sign-ins cannot both win. Returns true when this call made the user an admin.
 */
export function promoteFirstAdmin(db: Database.Database, userId: number, now: Date = new Date()): boolean {
  const result = db
    .prepare<[string, number]>(
      `UPDATE users SET role = 'admin', admin_bootstrap = 1, updated_at = ?
       WHERE id = ? AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')`,
    )
    .run(now.toISOString(), userId);
  return result.changes === 1;
}

export function listUserIdentities(
  db: Database.Database,
  userId: number,
): { provider: string; externalId: string; email: string | null }[] {
  return db
    .prepare<[number], { readonly provider: string; readonly external_id: string; readonly email: string | null }>(
      'SELECT provider, external_id, email FROM user_auth_identities WHERE user_id = ? ORDER BY provider ASC',
    )
    .all(userId)
    .map((r) => ({ provider: r.provider, externalId: r.external_id, email: r.email }));
}


export function getUserById(db: Database.Database, userId: number): AuthUser | null {
  const stmt = db.prepare<[number], UserRow>(
    `SELECT u.id, u.plex_user_id, u.auth_provider, u.username, u.email, u.email_verified, u.thumb, u.role, ${USER_SUBJECT_SQL} AS subject FROM users u WHERE u.id = ?`,
  );
  const row = stmt.get(userId);
  return row ? mapUserRow(row) : null;
}

/** Role of the local user behind every known `<provider>:<externalId>` identity. */
export function mapSubjectRoles(db: Database.Database): Map<string, UserRole> {
  const roles = new Map<string, UserRole>();
  const rows = db
    .prepare<[], { readonly provider: string; readonly external_id: string; readonly role: UserRole }>(
      `SELECT i.provider, i.external_id, u.role
       FROM user_auth_identities i JOIN users u ON u.id = i.user_id`,
    )
    .all();
  for (const row of rows) {
    roles.set(`${row.provider}:${row.external_id}`, row.role);
  }
  for (const user of listUsers(db)) {
    if (user.subject !== null && !roles.has(user.subject)) {
      roles.set(user.subject, user.role);
    }
  }
  return roles;
}

export function listUsers(db: Database.Database): AuthUser[] {
  const rows = db
    .prepare<[], UserRow>(
      `SELECT u.id, u.plex_user_id, u.auth_provider, u.username, u.email, u.email_verified, u.thumb, u.role, ${USER_SUBJECT_SQL} AS subject FROM users u ORDER BY u.id ASC`,
    )
    .all();
  return rows.map(mapUserRow);
}

export function listPlexUsernamesMap(db: Database.Database): Map<string, string> {
  const rows = db
    .prepare<[], { readonly plex_user_id: string; readonly username: string }>(
      'SELECT plex_user_id, username FROM users WHERE plex_user_id IS NOT NULL',
    )
    .all();
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.plex_user_id, row.username);
  }
  return map;
}

const DiscoverLayoutRowsDbSchema = z.array(DiscoverLayoutRowPrefSchema);

export function getUserDiscoverLayout(
  db: Database.Database,
  userId: number,
): DiscoverLayoutRowPref[] {
  const row = db
    .prepare<[number], { readonly layout_json: string }>(
      'SELECT layout_json FROM user_discover_layout WHERE user_id = ?',
    )
    .get(userId);
  if (!row) {
    return [];
  }
  try {
    const parsedJson: unknown = JSON.parse(row.layout_json);
    const parsed = DiscoverLayoutRowsDbSchema.safeParse(parsedJson);
    if (!parsed.success) {
      warnCorruptValue('user_discover_layout', 'layout_json', userId, 'schema_mismatch');
      return [];
    }
    return parsed.data;
  } catch (err) {
    warnCorruptValue('user_discover_layout', 'layout_json', userId, err instanceof Error ? err.name : 'parse_error');
    return [];
  }
}

export function setUserDiscoverLayout(
  db: Database.Database,
  userId: number,
  rows: readonly DiscoverLayoutRowPref[],
): DiscoverLayoutRowPref[] {
  const seen = new Set<string>();
  const normalized: DiscoverLayoutRowPref[] = [];
  for (const row of rows) {
    const key = row.key.trim();
    if (key.length === 0 || seen.has(key)) {
      continue;
    }
    seen.add(key);
    normalized.push({ key, hidden: Boolean(row.hidden) });
  }

  const now = new Date().toISOString();
  db.prepare<[number, string, string]>(
    `
    INSERT INTO user_discover_layout (user_id, layout_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      layout_json = excluded.layout_json,
      updated_at = excluded.updated_at
    `,
  ).run(userId, JSON.stringify(normalized), now);

  return normalized;
}

export type PreferencesWarning = (details: { readonly userId: number; readonly reason: string }) => void;

function defaultPreferences(): UserPreferences {
  return {
    ...DEFAULT_USER_PREFERENCES,
    hiddenServices: [],
    notificationEmail: {},
    notificationWebhook: {},
    notificationApprise: {},
    appriseTags: [],
  };
}

export function getUserPreferences(
  db: Database.Database,
  userId: number,
  onInvalid?: PreferencesWarning,
): UserPreferences {
  const row = db
    .prepare<[number], { readonly prefs_json: string }>(
      'SELECT prefs_json FROM user_preferences WHERE user_id = ?',
    )
    .get(userId);
  if (!row) {
    return defaultPreferences();
  }
  let reason: string;
  try {
    const parsed = UserPreferencesSchema.safeParse(JSON.parse(row.prefs_json));
    if (parsed.success) {
      return parsed.data;
    }
    reason = 'stored preferences failed schema validation';
  } catch (error) {
    reason = `stored preferences are not valid JSON: ${error instanceof Error ? error.name : 'unknown error'}`;
  }
  onInvalid?.({ userId, reason });
  return defaultPreferences();
}

export function updateUserPreferences(
  db: Database.Database,
  userId: number,
  patch: Partial<UserPreferences>,
  onInvalid?: PreferencesWarning,
): UserPreferences {
  const current = getUserPreferences(db, userId, onInvalid);
  const seen = new Set<string>();
  const hiddenServices: string[] = [];
  for (const raw of patch.hiddenServices ?? current.hiddenServices) {
    const slug = raw.trim();
    if (slug.length === 0 || seen.has(slug)) {
      continue;
    }
    seen.add(slug);
    hiddenServices.push(slug);
  }
  const merged: UserPreferences = {
    density: patch.density ?? current.density,
    hiddenServices,
    notificationEmail: { ...current.notificationEmail, ...(patch.notificationEmail ?? {}) },
    notificationWebhook: {
      ...current.notificationWebhook,
      ...(patch.notificationWebhook ?? {}),
    },
    notificationApprise: {
      ...current.notificationApprise,
      ...(patch.notificationApprise ?? {}),
    },
    appriseTags: [...new Set(patch.appriseTags ?? current.appriseTags)],
  };
  db.prepare<[number, string, string]>(
    `
    INSERT INTO user_preferences (user_id, prefs_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      prefs_json = excluded.prefs_json,
      updated_at = excluded.updated_at
    `,
  ).run(userId, JSON.stringify(merged), new Date().toISOString());
  return merged;
}
