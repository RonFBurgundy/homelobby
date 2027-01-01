import { migration as m001 } from './001_users_and_sessions.js';
import { migration as m002 } from './002_services.js';
import { migration as m003 } from './003_upgrades_and_donations.js';
import { migration as m004 } from './004_service_categories_and_links.js';
import { migration as m005 } from './005_book_user_activity.js';
import { migration as m006 } from './006_book_requests.js';
import { migration as m007 } from './007_ereader_devices.js';
import { migration as m008 } from './008_user_discover_layout.js';
import { migration as m009 } from './009_media_issues.js';
import { migration as m010 } from './010_user_preferences.js';
import { migration as m011 } from './011_book_requests_library_checked.js';
import { migration as m012 } from './012_local_request_ledger.js';
import { migration as m013 } from './013_user_notifications.js';
import { migration as m014 } from './014_external_identities.js';
import { migration as m015 } from './015_request_status_snapshots.js';
import { migration as m016 } from './016_user_webhooks.js';
import { migration as m017 } from './017_watcher_identity_hardening.js';
import { migration as m018 } from './018_onboarding.js';
import { migration as m019 } from './019_library_title_index.js';
import { migration as m020 } from './020_book_request_available_notified.js';
import { migration as m021 } from './021_plex_identity_signin_source.js';
import { migration as m022 } from './022_app_theme.js';
import { migration as m023 } from './023_app_settings.js';
import { migration as m024 } from './024_user_feature_denials.js';
import { migration as m025 } from './025_saved_items.js';
import { migration as m026 } from './026_library_genre_index.js';
import { migration as m027 } from './027_user_feature_denials_identity.js';
import { migration as m028 } from './028_library_series_index.js';
import { migration as m029 } from './029_library_series_position.js';
import { migration as m030 } from './030_onboarding_custom.js';
import { migration as m031 } from './031_auth_identities.js';
import { migration as m032 } from './032_library_title_index_title.js';
import { migration as m033 } from './033_feature_denials_subject.js';
import { migration as m034 } from './034_library_item_records.js';
import { migration as m035 } from './035_services_app_links.js';
import { migration as m036 } from './036_announcements.js';
import { migration as m037 } from './037_book_request_fulfilment.js';
import { migration as m038 } from './038_auth_provider_settings.js';
import { migration as m041 } from './041_user_totp.js';
import { migration as m044 } from './044_library_external_refs.js';
import { migration as m045 } from './045_identity_hardening.js';
import { migration as m046 } from './046_service_allowed_subjects.js';
import { migration as m050 } from './050_admin_bootstrap.js';
import { migration as m055 } from './055_library_series_lookups.js';
import { migration as m056 } from './056_service_launch_link_visibility.js';
import { migration as m057 } from './057_onboarding_placements_override.js';
import { migration as m058 } from './058_media_issues_kinds.js';
import { migration as m059 } from './059_watchlist_items.js';
import { migration as m060 } from './060_plex_user_tokens.js';
import { migration as m061 } from './061_watchlist_imports.js';
import { migration as m062 } from './062_plex_resign_in.js';
import { migration as m063 } from './063_media_issues_poster.js';
import { migration as m064 } from './064_plex_reports.js';
import { migration as m065 } from './065_plex_reports_notify.js';
import { migration as m066 } from './066_issue_target_hints.js';
import { migration as m067 } from './067_user_activity_events.js';
import { migration as m068 } from './068_book_bookmarks_to_saved_items.js';
import { migration as m069 } from './069_library_title_index_author_key.js';
import { migration as m070 } from './070_activity_events_backfill.js';
import type { Migration } from './types.js';

export type { Migration } from './types.js';

export const MIGRATIONS: readonly Migration[] = [
  m001,
  m002,
  m003,
  m004,
  m005,
  m006,
  m007,
  m008,
  m009,
  m010,
  m011,
  m012,
  m013,
  m014,
  m015,
  m016,
  m017,
  m018,
  m019,
  m020,
  m021,
  m022,
  m023,
  m024,
  m025,
  m026,
  m027,
  m028,
  m029,
  m030,
  m031,
  m032,
  m033,
  m034,
  m035,
  m036,
  m037,
  m038,
  m041,
  m044,
  m045,
  m046,
  m050,
  m055,
  m056,
  m057,
  m058,
  m059,
  m060,
  m061,
  m062,
  m063,
  m064,
  m065,
  m066,
  m067,
  m068,
  m069,
  m070,
];
