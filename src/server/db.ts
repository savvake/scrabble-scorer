import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import {BUILTIN_ENGLISH_SET, BUILTIN_ARABIC_SET} from '../engine/tileset.ts';

export const BUILTIN_OWNER_HASH = '__BUILTIN__';

export function openDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, {recursive: true});
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS rooms (
      code TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      settings_json TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS members (
      room_code TEXT NOT NULL,
      member_id TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      is_host INTEGER NOT NULL,
      PRIMARY KEY (room_code, member_id),
      FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS events (
      room_code TEXT NOT NULL,
      seq INTEGER NOT NULL,
      json TEXT NOT NULL,
      PRIMARY KEY (room_code, seq),
      FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tile_sets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      locale TEXT NOT NULL,
      direction TEXT NOT NULL,
      json TEXT NOT NULL,
      owner_key_hash TEXT NOT NULL,
      revision INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  const now = Date.now();
  const insertBuiltIn = db.prepare(`
    INSERT OR IGNORE INTO tile_sets (
      id, name, locale, direction, json, owner_key_hash, revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  for (const set of [BUILTIN_ENGLISH_SET, BUILTIN_ARABIC_SET]) {
    insertBuiltIn.run(
      set.id,
      set.name,
      set.locale,
      set.direction,
      JSON.stringify(set),
      BUILTIN_OWNER_HASH,
      now,
      now,
    );
  };

  return db;
}
