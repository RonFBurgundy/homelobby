import type Database from 'better-sqlite3';
import type { ZodType } from 'zod';

interface SettingRow {
  readonly value_json: string;
}

/**
 * Reads one admin setting. A missing row and an unreadable row both return null; the unreadable
 * one is also reported through `onCorrupt` so the caller can log it with its own logger.
 */
export function readSetting<T>(
  db: Database.Database,
  key: string,
  schema: ZodType<T>,
  onCorrupt: (err: Error) => void,
): T | null {
  const row = db
    .prepare<[string], SettingRow>('SELECT value_json FROM app_settings WHERE key = ?')
    .get(key);
  if (!row) return null;
  try {
    return schema.parse(JSON.parse(row.value_json));
  } catch (err) {
    onCorrupt(err instanceof Error ? err : new Error('Unknown setting parse error'));
    return null;
  }
}

export function writeSetting(db: Database.Database, key: string, value: unknown): void {
  db.prepare<[string, string, string]>(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), new Date().toISOString());
}

export function deleteSetting(db: Database.Database, key: string): void {
  db.prepare<[string]>('DELETE FROM app_settings WHERE key = ?').run(key);
}
