import type { KdfParams, WrappedKeys } from './crypto.ts'

/** Wire format between clients and the server. Every `meta` / `secret` string is ciphertext. */
export interface WireRecord {
  id: string
  rev: number
  seq: number
  deleted: boolean
  meta: string
  hasSecret: boolean
  updatedAt: number
}
export type WireOp =
  /**
   * `secret` left out keeps the stored value; null removes it. `baseRev` 0 creates.
   * `live` marks a new record as a copy of outside data: it is logged as a refresh and older versions are not kept.
   * A change that does not say so ends that, because the server cannot see whether it is true.
   */
  | { op: 'put'; id: string; baseRev: number; meta: string; secret?: string | null; live?: true }
  | { op: 'delete'; id: string; baseRev: number; live?: true }

export type SecretsScope = 'none' | 'use' | 'reveal'
export interface Scopes {
  write: boolean
  secrets: SecretsScope
  /** Can download the encrypted backup and nothing else. Such a token has no keys, so it opens nothing. */
  backup?: true
}
export interface Status {
  app: 'vibehangar'
  version: string
  initialized: boolean
  kdf?: KdfParams
  salt?: string
  /** Whether a passkey can open this vault. */
  passkeys?: true
  /** The password alone is not enough: a browser that is new here needs a code too. */
  second?: true
  /** The password only works together with a key that browsers keep which were used before. */
  browserKey?: true
  /** Proof for those browsers that the owner turned that off. */
  browserOff?: string
  /** Only on a server that holds many vaults: who may create one, or that this is one of them. */
  hosted?: { signups: 'open' | 'invite' | 'closed'; /** People sign up with their email. */ accounts: boolean } | { vault: true }
}
export interface SessionInfo {
  kind: 'owner' | 'token'
  name: string
  scopes: Scopes
  keys: WrappedKeys
  /** Of the server, so that a program notices when it is an old one. Since 0.7.131. */
  version?: string
}
export interface TokenInfo {
  id: string
  name: string
  scopes: Scopes
  createdAt: number
  lastUsedAt: number | null
  expiresAt: number | null
  /** Turned off for now. Unlike a revoked token it can be turned on again. */
  paused: boolean
}
/** A fingerprint, face or security key that opens the vault without the password. */
export interface PasskeyInfo {
  id: string
  name: string
  createdAt: number
  lastUsedAt: number | null
}
/** A browser that is signed in. */
export interface SignedIn {
  id: string
  device: string | null
  via: 'password' | 'recovery' | 'passkey'
  since: number
  lastUsedAt: number
  /** The one that asks. */
  here: boolean
}
/** The code from a phone that is asked for next to the password. */
export interface SecondStep {
  on: boolean
  since: number | null
  /** Browsers that are not asked for a while. */
  devices: number
}
/** The main switch for AI tools and the command line. */
export interface AiAccess {
  on: boolean
  /** When it turns itself off. */
  until: number | null
}
export interface AuditEntry {
  id: number
  at: number
  actor: string
  action: string
  /** In an old entry with very many of them, only the first ones. */
  recordIds: string[]
  /** How many there were, when that is more. */
  total?: number
  /** For a sign-in: what kind of browser it was, such as "Chrome on Mac". */
  device?: string
}
/** How many items one actor touched with one action, in a quarter of an hour. */
export interface AuditCount {
  at: number
  actor: string
  action: string
  n: number
}
export interface Revision {
  /** Place of the record in the order of changes, to ask for the next part of a long trash. */
  seq: number
  recordId: string
  rev: number
  meta: string
  hasSecret: boolean
  at: number
  by: string
  /** True when the record is currently in the trash. */
  deleted: boolean
}
/** A backup without its records and files, which are sent in pieces. The values are as the server stores them. */
export interface BackupHead {
  format: string
  version: number
  exportedAt: string
  vault: object
  tokens: object[]
  /** Missing in backups from before version 0.7. */
  ai?: AiAccess
  fileIds: string[]
}
export interface SetupBody {
  setupCode: string
  kdf: KdfParams
  salt: string
  passwordAuth: string
  recoveryAuth: string
  passwordKeys: WrappedKeys
  recoveryKeys: WrappedKeys
  /** Version of the terms that was accepted. */
  terms?: string
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export class Api {
  base: string
  auth: string | null
  /** Which AI tool is asking, shown in the activity log next to the token's name. */
  client?: string
  /** Only while restoring a backup, when there is no password to sign in with yet. */
  setupCode?: string
  constructor(base: string, auth: string | null = null) {
    this.base = base.replace(/\/+$/, '')
    this.auth = auth
  }
  private async send(method: string, path: string, body?: BodyInit, type?: string): Promise<Response> {
    let res: Response
    try {
      res = await fetch(`${this.base}/api${path}`, {
        method,
        body,
        headers: {
          ...(type ? { 'Content-Type': type } : {}),
          ...(this.auth ? { Authorization: `Bearer ${this.auth}` } : {}),
          ...(this.client ? { 'X-Client': this.client } : {}),
          ...(this.setupCode ? { 'X-Setup-Code': this.setupCode } : {}),
        },
      })
    } catch {
      throw new ApiError(0, `Could not reach Vibehangar${this.base ? ` at ${this.base}` : ''}. Is the server running?`)
    }
    if (!res.ok) {
      const msg = await res.json().then((j) => (j as { error?: string }).error, () => undefined)
      throw new ApiError(res.status, msg ?? `The server answered with ${res.status}.`)
    }
    return res
  }
  async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.send(method, path, body === undefined ? undefined : JSON.stringify(body), body === undefined ? undefined : 'application/json')
    return (await res.json()) as T
  }
  async getBytes(path: string): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await (await this.send('GET', path)).arrayBuffer())
  }
  async putBytes(path: string, body: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.send('PUT', path, body, 'application/octet-stream')
  }
}
