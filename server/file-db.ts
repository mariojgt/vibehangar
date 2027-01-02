import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Db, SqlValue } from './db.ts'

/** SQLite in a file, or in memory for tests. */
export class FileDb implements Db {
  maxValue = Infinity
  private raw: DatabaseSync
  private cache = new Map<string, ReturnType<DatabaseSync['prepare']>>()

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    this.raw = new DatabaseSync(file)
    if (file !== ':memory:') chmodSync(file, 0o600)
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;')
  }
  private stmt(sql: string) {
    let s = this.cache.get(sql)
    if (!s) this.cache.set(sql, (s = this.raw.prepare(sql)))
    return s
  }
  get<T>(sql: string, ...args: SqlValue[]): T | undefined {
    return this.stmt(sql).get(...args) as T | undefined
  }
  all<T>(sql: string, ...args: SqlValue[]): T[] {
    return this.stmt(sql).all(...args) as T[]
  }
  run(sql: string, ...args: SqlValue[]): number {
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
  size(): number {
    // Without the pages that deleted data left free, because they are used again.
    return this.get<{ n: number }>('SELECT (page_count - freelist_count) * page_size AS n FROM pragma_page_count, pragma_freelist_count, pragma_page_size')!.n
  }
  scrub(): void {
    this.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  }
  close(): void {
    this.raw.close()
  }
}
