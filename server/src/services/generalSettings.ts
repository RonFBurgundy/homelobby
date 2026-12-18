import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  AppNameSchema,
  PageIdSchema,
  type AdminGeneralSettings,
  type UpdateGeneralSettings,
} from '@homelobby/shared';
import { deleteSetting, readSetting, writeSetting } from '../db/appSettings.js';

export const GENERAL_SETTINGS_KEY = 'general';

const StoredSchema = z.object({
  appName: AppNameSchema.optional(),
  landingPage: PageIdSchema.optional(),
});
type Stored = z.infer<typeof StoredSchema>;

export interface GeneralSettingsLogger {
  warn(obj: object, msg: string): void;
}

export interface GeneralSettingsService {
  appName(): string;
  landingPage(): string | null;
  adminView(): AdminGeneralSettings;
  update(patch: UpdateGeneralSettings): void;
}

export interface CreateGeneralSettingsOptions {
  readonly db: Database.Database;
  readonly fallbackAppName: string;
  readonly logger?: GeneralSettingsLogger;
}

export function createGeneralSettings(opts: CreateGeneralSettingsOptions): GeneralSettingsService {
  const { db, fallbackAppName, logger } = opts;

  let state: Stored =
    readSetting(db, GENERAL_SETTINGS_KEY, StoredSchema, (err) => {
      logger?.warn({ key: GENERAL_SETTINGS_KEY, err: err.message }, 'Ignoring unreadable general settings');
    }) ?? {};

  return {
    appName: () => state.appName ?? fallbackAppName,
    landingPage: () => state.landingPage ?? null,
    adminView() {
      return {
        appName: {
          value: state.appName ?? fallbackAppName,
          fallback: fallbackAppName,
          overridden: state.appName !== undefined,
        },
        landingPage: state.landingPage ?? null,
      };
    },
    update(patch) {
      const next: Stored = { ...state };
      if (patch.appName !== undefined) {
        if (patch.appName.source === 'env') delete next.appName;
        else next.appName = patch.appName.value;
      }
      if (patch.landingPage !== undefined) {
        // The server does not know the frontend's pages, so an unknown id is stored as is; the
        // browser falls back to automatic when that page is missing or hidden.
        if (patch.landingPage === null) delete next.landingPage;
        else next.landingPage = patch.landingPage;
      }
      // Database first, memory second: a failed write leaves the live state untouched.
      if (next.appName === undefined && next.landingPage === undefined) {
        deleteSetting(db, GENERAL_SETTINGS_KEY);
      } else {
        writeSetting(db, GENERAL_SETTINGS_KEY, next);
      }
      state = next;
    },
  };
}
