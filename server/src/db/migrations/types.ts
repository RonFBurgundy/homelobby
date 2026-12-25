import type Database from 'better-sqlite3';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly up: (db: Database.Database) => void;
  /** Run with `PRAGMA foreign_keys = OFF` (outside the transaction) for table rebuilds. */
  readonly foreignKeysOff?: boolean;
}
