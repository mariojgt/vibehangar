import { Api, type AiAccess, type WireOp, type WireRecord, type Scopes, type SessionInfo } from './api.ts'
import { Box, fingerprint, newId, parseToken, splitSecret, unwrapKeys, type Bytes, type VaultKeys } from './crypto.ts'
import { toData, type Data, type Entity, type Rec } from './model.ts'

export type Change =
  | { put: Entity; id?: string; secret?: string | null; live?: true }
  | { remove: string }

const PAGE = 500

/** Strips the bookkeeping fields, leaving what gets encrypted. */
function bare(r: Entity | Rec): Entity {
  const { id: _i, rev: _r, updatedAt: _u, hasSecret: _h, ...rest } = r as Rec
  return rest as Entity
}

/** Decrypted view of the vault. Shared by the web UI, the CLI and the MCP server. */
export class Vault {
  api: Api
  keys: VaultKeys
  scopes: Scopes
  records = new Map<string, Rec>()
  /** The main switch for AI tools. Only the owner gets to see it. */
  ai: AiAccess = { on: true, until: null }
  /** Wrong passwords somebody tried since the owner last signed in. */
  wrongTries = 0
  /** Version of the terms the owner accepted. */
  terms: string | null = null
  private metaBox: Box
  private secretBox: Box | null
  private seq = 0
  private cached: Data | null = null
  private syncing: Promise<boolean> | null = null

  constructor(api: Api, keys: VaultKeys, scopes: Scopes) {
    this.api = api
    this.keys = keys
    this.scopes = scopes
    this.metaBox = new Box(keys.meta)
    this.secretBox = keys.secret ? new Box(keys.secret) : null
  }

  static async fromToken(url: string, token: string): Promise<Vault> {
    const { id, secret } = parseToken(token)
    const { auth, wrapKey } = await splitSecret(secret, 'token')
    const api = new Api(url, `t.${id}.${auth}`)
    const me = await api.json<SessionInfo>('GET', '/session')
    const vault = new Vault(api, await unwrapKeys(me.keys, wrapKey, `token:${id}`), me.scopes)
    await vault.sync()
    return vault
  }

  get data(): Data {
    return (this.cached ??= toData(this.records.values()))
  }

  /** After the vault got new keys: everything is read again with them. */
  async useKeys(keys: VaultKeys): Promise<void> {
    if (this.syncing) await this.syncing.catch(() => {})
    this.keys = keys
    this.metaBox = new Box(keys.meta)
    this.secretBox = keys.secret ? new Box(keys.secret) : null
    this.seq = 0
    await this.sync()
  }

  /** Pulls changes made elsewhere. Returns whether anything changed. */
  sync(): Promise<boolean> {
    return (this.syncing ??= this.pull().finally(() => (this.syncing = null)))
  }
  private async pull(): Promise<boolean> {
    let changed = false
    // In pages, so that opening a large vault stays light for the server.
    for (let more = true; more; ) {
      const res = await this.api.json<{ seq: number; records: WireRecord[]; more?: boolean; ai?: AiAccess }>('GET', `/records?since=${this.seq}&limit=${PAGE}`)
      const opened = await Promise.all(
        res.records.map(async (w) => ({ w, data: w.deleted ? null : (JSON.parse(await this.metaBox.open(w.meta, `meta/${w.id}`)) as Entity) })),
      )
      for (const { w, data } of opened) {
        if (data) this.records.set(w.id, { ...data, id: w.id, rev: w.rev, updatedAt: w.updatedAt, hasSecret: w.hasSecret } as Rec)
        else this.records.delete(w.id)
      }
      this.seq = res.seq
      if (opened.length) this.cached = null
      changed ||= opened.length > 0
      if (res.ai && (res.ai.on !== this.ai.on || res.ai.until !== this.ai.until)) {
        this.ai = res.ai
        changed = true
      }
      // A server from before version 0.6 sends everything at once.
      more = !!res.more
    }
    return changed
  }

  /** Applies all changes or none. Returns the ids in the order given. */
  async commit(changes: Change[]): Promise<string[]> {
    if (!changes.length) return []
    const ids: string[] = []
    const ops: WireOp[] = []
    for (const c of changes) {
      if ('remove' in c) {
        ids.push(c.remove)
        ops.push({ op: 'delete', id: c.remove, baseRev: this.records.get(c.remove)?.rev ?? 0 })
        continue
      }
      const id = c.id ?? newId()
      ids.push(id)
      const data = bare(c.put)
      const op: WireOp = { op: 'put', id, baseRev: this.records.get(id)?.rev ?? 0, meta: '', ...(c.live && { live: true as const }) }
      if (c.secret !== undefined) {
        if (c.secret === null) op.secret = null
        else {
          if (data.kind === 'secret') data.fp = c.secret.length >= 12 ? await fingerprint(this.secretKey, c.secret) : undefined
          op.secret = await this.box.seal(c.secret, `secret/${id}`)
        }
      }
      op.meta = await this.metaBox.seal(JSON.stringify(data), `meta/${id}`)
      ops.push(op)
    }
    await this.api.json('POST', '/batch', { ops })
    // A sync already in flight may have started before this write, so let it finish first.
    if (this.syncing) await this.syncing
    await this.sync()
    return ids
  }

  /** Turns everything that uses a token on or off at once. */
  async setAi(on: boolean, until: number | null = null): Promise<void> {
    this.ai = await this.api.json<AiAccess>('POST', '/ai', { on, until })
  }

  get<T extends Entity>(id: string): Rec<T> | undefined {
    return this.records.get(id) as Rec<T> | undefined
  }
  async create(entity: Entity, secret?: string): Promise<string> {
    return (await this.commit([{ put: entity, secret }]))[0]!
  }
  async patch<T extends Entity>(id: string, fields: Partial<T>): Promise<void> {
    const cur = this.records.get(id)
    if (!cur) throw new Error('That item no longer exists.')
    await this.commit([{ id, put: { ...cur, ...fields } as Entity }])
  }

  private get secretKey(): Bytes {
    if (!this.keys.secret) throw new Error('This token cannot use secret values. Create one with secrets access in Vibehangar under Connect AI.')
    return this.keys.secret
  }
  private get box(): Box {
    void this.secretKey
    return this.secretBox!
  }

  /** Decrypts secret values. Each read is written to the activity log on the server. */
  async readSecrets(ids: string[]): Promise<Map<string, string>> {
    const box = this.box
    const out = new Map<string, string>()
    for (let i = 0; i < ids.length; i += 500) {
      const res = await this.api.json<Record<string, string>>('POST', '/secrets/read', { ids: ids.slice(i, i + 500) })
      await Promise.all(Object.entries(res).map(async ([id, ct]) => out.set(id, await box.open(ct, `secret/${id}`))))
    }
    return out
  }

  async uploadFile(entry: Omit<Extract<Entity, { kind: 'file' }>, 'kind' | 'size'>, content: Bytes): Promise<string> {
    const id = newId()
    await this.api.putBytes(`/files/${id}`, await this.box.sealBytes(content, `file/${id}`))
    await this.commit([{ id, put: { kind: 'file', size: content.length, ...entry } }])
    return id
  }
  async downloadFile(id: string): Promise<Bytes> {
    return this.box.openBytes(await this.api.getBytes(`/files/${id}`), `file/${id}`)
  }

  async openRevision(r: { recordId: string; meta: string }): Promise<Entity> {
    return JSON.parse(await this.metaBox.open(r.meta, `meta/${r.recordId}`)) as Entity
  }
}
