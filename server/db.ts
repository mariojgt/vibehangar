import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS vault (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  created_at INTEGER NOT NULL,
  kdf TEXT NOT NULL,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  password_keys TEXT NOT NULL,
  recovery_keys TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY,
  rev INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL,
  meta TEXT NOT NULL,
  secret TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  live INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS records_seq ON records (seq);
CREATE TABLE IF NOT EXISTS revisions (
  record_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  meta TEXT NOT NULL,
  secret TEXT,
  at INTEGER NOT NULL,
  by TEXT NOT NULL,
  PRIMARY KEY (record_id, rev)
) STRICT;
CREATE TABLE IF NOT EXISTS blobs (
  id TEXT PRIMARY KEY,
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  scopes TEXT NOT NULL,
  auth_hash TEXT NOT NULL,
  keys TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  expires_at INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  record_ids TEXT NOT NULL
) STRICT;
PRAGMA user_version = 2;
`

export class Db {
  raw: DatabaseSync
  private cache = new Map<string, ReturnType<DatabaseSync['prepare']>>()

  constructor(dataDir: string) {
    if (dataDir === ':memory:') this.raw = new DatabaseSync(':memory:')
    else {
      mkdirSync(dataDir, { recursive: true, mode: 0o700 })
      const file = join(dataDir, 'vault.db')
      this.raw = new DatabaseSync(file)
      chmodSync(file, 0o600)
    }
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;')
    this.raw.exec(SCHEMA)
    // Vaults made by version 0.1 do not have this column yet.
    if (!this.raw.prepare('PRAGMA table_info(records)').all().some((c) => c.name === 'live')) this.raw.exec('ALTER TABLE records ADD COLUMN live INTEGER NOT NULL DEFAULT 0')
  }
  private stmt(sql: string) {
    let s = this.cache.get(sql)
    if (!s) this.cache.set(sql, (s = this.raw.prepare(sql)))
    return s
  }
  get<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
    return this.stmt(sql).get(...args) as T | undefined
  }
  all<T>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.stmt(sql).all(...args) as T[]
  }
  run(sql: string, ...args: SQLInputValue[]): number {
    return Number(this.stmt(sql).run(...args).changes)
  }
  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      this.raw.exec('COMMIT')
      return out
    } catch (e) {
      this.raw.exec('ROLLBACK')
      throw e
    }
  }
  close(): void {
    this.raw.close()
  }
}
