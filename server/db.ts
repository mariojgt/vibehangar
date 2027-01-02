/** The database as the rest of the server sees it. It knows neither files nor Cloudflare, so the same code runs on both. */
export type SqlValue = string | number | null | Uint8Array

export interface Db {
  get<T>(sql: string, ...args: SqlValue[]): T | undefined
  all<T>(sql: string, ...args: SqlValue[]): T[]
  /** Above 0 when something changed. */
  run(sql: string, ...args: SqlValue[]): number
  /** All or nothing. The function must not wait for anything. */
  tx<T>(fn: () => T): T
  /** Bytes in use. */
  size(): number
  /** Largest value one row can hold. Longer files are kept in parts. */
  maxValue: number
  /** Makes sure deleted data is gone from disk, where the server can do that. */
  scrub(): void
  close(): void
}

/** What a vault and the list of vaults both need: who guessed wrong lately. Cleared by the next sign-in an hour later. */
const SHARED = ['CREATE TABLE IF NOT EXISTS attempts (who TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL, at INTEGER NOT NULL) STRICT']

const VAULT = [
  ...SHARED,
  `CREATE TABLE IF NOT EXISTS vault (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    created_at INTEGER NOT NULL,
    kdf TEXT NOT NULL,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    recovery_hash TEXT NOT NULL,
    password_keys TEXT NOT NULL,
    recovery_keys TEXT NOT NULL,
    terms TEXT,
    terms_at INTEGER,
    browser_key TEXT,
    browser_off TEXT
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS records (
    id TEXT PRIMARY KEY,
    rev INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    deleted INTEGER NOT NULL,
    meta TEXT NOT NULL,
    secret TEXT,
    updated_at INTEGER NOT NULL,
    updated_by TEXT NOT NULL,
    live INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  'CREATE UNIQUE INDEX IF NOT EXISTS records_seq ON records (seq)',
  `CREATE TABLE IF NOT EXISTS revisions (
    record_id TEXT NOT NULL,
    rev INTEGER NOT NULL,
    meta TEXT NOT NULL,
    secret TEXT,
    at INTEGER NOT NULL,
    by TEXT NOT NULL,
    until INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (record_id, rev)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS blobs (
    id TEXT PRIMARY KEY,
    data BLOB NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT`,
  // The rest of a file that is too long for one row. Goes away together with its first part.
  'CREATE TABLE IF NOT EXISTS blob_parts (id TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (id, n)) STRICT',
  'CREATE TRIGGER IF NOT EXISTS blob_parts_follow AFTER DELETE ON blobs BEGIN DELETE FROM blob_parts WHERE id = OLD.id; END',
  `CREATE TABLE IF NOT EXISTS tokens (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    scopes TEXT NOT NULL,
    auth_hash TEXT NOT NULL,
    keys TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER,
    expires_at INTEGER,
    paused INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  // A passkey opens the vault like the password does: its secret is turned into a sign-in value, of which only the hash is here, and a key that the server never sees.
  'CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, name TEXT NOT NULL, auth_hash TEXT NOT NULL, keys TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER) STRICT',
  // The second step for the password. The server has to know the secret, or it could not check a code.
  'CREATE TABLE IF NOT EXISTS second (id INTEGER PRIMARY KEY CHECK (id = 1), secret TEXT NOT NULL, last INTEGER NOT NULL, at INTEGER NOT NULL, wrong INTEGER NOT NULL DEFAULT 0, until INTEGER NOT NULL DEFAULT 0) STRICT',
  // Browsers that gave a code lately, by the hash of what they show instead.
  'CREATE TABLE IF NOT EXISTS trusted (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL) STRICT',
  // While a vault gets new keys: who is doing it, and what has been encrypted again so far.
  'CREATE TABLE IF NOT EXISTS rekey (id INTEGER PRIMARY KEY CHECK (id = 1), session TEXT NOT NULL, at INTEGER NOT NULL) STRICT',
  'CREATE TABLE IF NOT EXISTS rekey_rows (kind TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, meta TEXT NOT NULL, secret TEXT, PRIMARY KEY (kind, id, rev)) STRICT',
  // The main switch for everything that uses a token. No row means on.
  'CREATE TABLE IF NOT EXISTS ai (id INTEGER PRIMARY KEY CHECK (id = 1), allowed INTEGER NOT NULL, until INTEGER) STRICT',
  // Only the hash of a session is stored, so a copy of the database does not sign anyone in.
  'CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, via TEXT NOT NULL, started INTEGER NOT NULL DEFAULT 0, device TEXT) STRICT',
  `CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    record_ids TEXT NOT NULL,
    device TEXT,
    n INTEGER
  ) STRICT`,
  "CREATE INDEX IF NOT EXISTS audit_failed ON audit (id) WHERE action = 'login.failed'",
]
const REGISTRY = [
  ...SHARED,
  'CREATE TABLE IF NOT EXISTS vaults (name TEXT PRIMARY KEY, created_at INTEGER NOT NULL, setup_code TEXT) STRICT',
  'CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, uses INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT',
  // Who signs in with what: a username, or an email address where the server asks for one. The column is from before there were usernames.
  'CREATE TABLE IF NOT EXISTS accounts (email TEXT PRIMARY KEY, vault TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL) STRICT',
  // Vaults from before version 0.7.114 are kept under the username. Outside they have an address that says nothing.
  'CREATE TABLE IF NOT EXISTS addresses (address TEXT PRIMARY KEY, vault TEXT NOT NULL UNIQUE) STRICT',
  // A random value of this server. It opens nothing: it makes the answer for a username that does not exist look like any other.
  'CREATE TABLE IF NOT EXISTS decoy (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL) STRICT',
  // Codes and counters hold a hash of the address, never the address of someone without an account.
  'CREATE TABLE IF NOT EXISTS codes (who TEXT PRIMARY KEY, hash TEXT NOT NULL, fresh INTEGER NOT NULL, invite TEXT, tries INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT',
  'CREATE TABLE IF NOT EXISTS mails (who TEXT NOT NULL, at INTEGER NOT NULL) STRICT',
  'CREATE TABLE IF NOT EXISTS made (who TEXT NOT NULL, at INTEGER NOT NULL) STRICT',
]

/** Goes up when a table or column is added, so Cloudflare only prepares a vault again when there is something to do. */
export const SCHEMA = 13

export function prepareVault(db: Db): void {
  for (const sql of VAULT) db.run(sql)
  // Columns that older vaults do not have yet.
  const has = (table: string, column: string) => db.all<{ name: string }>(`PRAGMA table_info(${table})`).some((c) => c.name === column)
  if (!has('records', 'live')) db.run('ALTER TABLE records ADD COLUMN live INTEGER NOT NULL DEFAULT 0')
  if (!has('tokens', 'paused')) db.run('ALTER TABLE tokens ADD COLUMN paused INTEGER NOT NULL DEFAULT 0')
  if (!has('vault', 'terms')) for (const c of ['terms TEXT', 'terms_at INTEGER']) db.run(`ALTER TABLE vault ADD COLUMN ${c}`)
  if (!has('vault', 'browser_key')) for (const c of ['browser_key', 'browser_off']) db.run(`ALTER TABLE vault ADD COLUMN ${c} TEXT`)
  if (!has('revisions', 'until')) db.run('ALTER TABLE revisions ADD COLUMN until INTEGER NOT NULL DEFAULT 0')
  for (const table of ['sessions', 'audit']) if (!has(table, 'device')) db.run(`ALTER TABLE ${table} ADD COLUMN device TEXT`)
  if (!has('audit', 'n')) db.run('ALTER TABLE audit ADD COLUMN n INTEGER')
  if (!has('second', 'wrong')) for (const c of ['wrong', 'until']) db.run(`ALTER TABLE second ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`)
  if (!has('sessions', 'started')) db.run('ALTER TABLE sessions ADD COLUMN started INTEGER NOT NULL DEFAULT 0')
}
export function prepareRegistry(db: Db): void {
  for (const sql of REGISTRY) db.run(sql)
}
