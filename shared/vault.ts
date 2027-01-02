import { Api, ApiError, type AiAccess, type Revision, type WireOp, type WireRecord, type Scopes, type SessionInfo } from './api.ts'
import { Box, fingerprint, keyName, newId, parseToken, printOf, splitSecret, unwrapKeys, type Bytes, type VaultKeys } from './crypto.ts'
import { endOfFile, endOfValue } from './ends.ts'
import { mend } from './mend.ts'
import { toData, type Data, type Entity, type Rec } from './model.ts'

/**
 * `rev` is the version of the item that the change was made from. Left out, it is taken from `put` when that is a changed
 * copy of the item, and otherwise from the newest copy here. The server refuses a change of a version that is gone.
 */
export type Change =
  | { put: Entity; id?: string; rev?: number; secret?: string | null; live?: true }
  | { remove: string; rev?: number; live?: true }

const PAGE = 500

/** What a device keeps about a vault, to notice when the server comes back with an older one. */
interface Seen {
  seq: number
  at: number
  /** When each item was saved. */
  items: Record<string, number>
}
/** About 50 letters for each, and a browser keeps five million. More than this nobody has, and the newest ones stay. */
const SEEN_ITEMS = 20_000

/**
 * Part of what locks a value. The token of a connected account has its own word, because a program that may edit but
 * not read values could otherwise dress up a variable as an account, and have the owner's page send it out.
 */
const lockFor = (kind: string | undefined) => (kind === 'connection' ? 'connection' : 'secret')
/** Before version 0.7.17 they had the same word. Those still open when they were last saved before this day. */
const OLD_TOKENS_UNTIL = Date.UTC(2027, 1, 1)

/** Strips the bookkeeping fields, leaving what gets encrypted. */
function bare(r: Entity | Rec): Entity {
  const { id: _i, rev: _r, updatedAt: _u, hasSecret: _h, ...rest } = r as Rec
  return rest as Entity
}

/** The fingerprints of the last ten values that a variable had before this one. A short value has none, and is written as ''. */
function earlier(now: Rec | undefined, fp?: string): string[] | undefined {
  if (now?.kind !== 'secret') return undefined
  const was = now.was ?? []
  const old = now.fp ?? ''
  if (fp === undefined || !now.hasSecret || (fp && fp === old)) return now.was
  return [old, ...was.filter((x) => x !== old)].slice(0, 10)
}

/** Decrypted view of the vault. Shared by the web UI, the CLI and the MCP server. */
export class Vault {
  api: Api
  keys: VaultKeys
  scopes: Scopes
  records = new Map<string, Rec>()
  /** Items these keys do not open, with their version. Only a program that saves nonsense makes them. */
  unreadable = new Map<string, number>()
  /** The main switch for AI tools. Only the owner gets to see it. */
  ai: AiAccess = { on: true, until: null }
  /** Wrong passwords somebody tried since the owner last signed in. */
  wrongTries = 0
  /** How often somebody since then had the right password, but not the code. */
  stoppedTries = 0
  /** What browsers of the owner keep, when the password only works there. Undefined when there is one that cannot be opened. */
  browserKey: Bytes | null | undefined = null
  /** What the server runs, as it says to programs. */
  serverVersion?: string
  /** Version of the terms the owner accepted. */
  terms: string | null = null
  /** When the copy we have of each item was saved. It is written inside the encrypted part, so the server cannot change it. */
  private saved = new Map<string, number>()
  /** The same, of the newest copy this device ever got. */
  private newest = new Map<string, number>()
  /** Items that the server gave an older copy of than it did before. */
  older = new Set<string>()
  /** Called as soon as something turns out to be older than it should be, and before anybody gets a value that is. */
  onOlder: (() => void) | null = null
  /** Set when the server has fewer changes than it had at this time. */
  wentBack: number | null = null
  /** The vault has other encryption keys than this device saw, and does not say that it had those before. */
  otherKeys = false
  /** What the encrypted value of each item looks like. Like the time, it is inside the encrypted part. */
  private prints = new Map<string, string>()
  private metaBox: Box
  private secretBox: Box | null
  private seq = 0
  private cached: Data | null = null
  private syncing: Promise<boolean> | null = null
  private paused: Promise<void> | null = null
  /** A change was sent and its answer never came. Look at what is saved before doing it again. */
  unsure = false
  /** What was sent in such a change, until the next sync shows whether it arrived. */
  private sought: { metas: Set<string>; found: boolean } | null = null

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
    if (me.scopes.backup) throw new Error('This token can only make backups. Create one for AI tools under Connect AI.')
    const vault = new Vault(api, await unwrapKeys(me.keys, wrapKey, `token:${id}`), me.scopes)
    vault.serverVersion = me.version
    await vault.sync()
    return vault
  }

  get data(): Data {
    return (this.cached ??= toData(this.records.values()))
  }

  /** Nothing is saved until the returned function is called. What was locked with the old keys would be lost after the vault got new ones. */
  pause(): () => void {
    let go = () => {}
    const mine = (this.paused = new Promise<void>((done) => (go = done)))
    return () => {
      if (this.paused === mine) this.paused = null
      go()
    }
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
    const [known, back] = [this.older.size, this.wentBack]
    // In pages, so that opening a large vault stays light for the server.
    for (let more = true; more; ) {
      const res = await this.api.json<{ seq: number; records: WireRecord[]; more?: boolean; ai?: AiAccess }>('GET', `/records?since=${this.seq}&limit=${PAGE}`)
      if (res.seq < this.seq) {
        // The server lost changes it had a moment ago, as with an old copy of its database. So nothing here is sure to be the newest.
        this.wentBack ??= Date.now()
        this.seq = 0
        this.records.clear()
        this.prints.clear()
        this.unreadable.clear()
        this.cached = null
        changed = true
        continue
      }
      const opened = await Promise.all(
        // Each on its own, so that one damaged item does not keep the owner from all the others.
        res.records.map(async (w) => ({ w, ...(w.deleted ? { data: null } : await this.openMeta(w.id, w.meta).catch(() => ({ data: undefined }))) }) as { w: WireRecord; data?: Entity | null; at?: number; print?: string }),
      )
      for (const { w, data, at, print } of opened) {
        if (this.sought?.metas.has(w.meta)) this.sought.found = true
        if (data && data.kind !== 'live') this.compare(w.id, at)
        // So that a copy from before it was deleted is an older one.
        else if (data === null && this.newest.has(w.id)) this.newest.set(w.id, Math.max(this.newest.get(w.id)!, (this.saved.get(w.id) ?? 0) + 1))
        if (data && print) this.prints.set(w.id, print)
        else this.prints.delete(w.id)
        if (data === undefined) this.unreadable.set(w.id, w.rev)
        else this.unreadable.delete(w.id)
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
    if (this.older.size > known || this.wentBack !== back) this.onOlder?.()
    return changed
  }

  private compare(id: string, at: number | undefined): void {
    const before = this.newest.get(id) ?? 0
    // Saved by a version from before 0.7.40, which did not write down when. What was written down once stays so.
    if (at === undefined) {
      this.saved.delete(id)
      if (before) this.older.add(id)
      return
    }
    this.saved.set(id, at)
    if (at < before) this.older.add(id)
    else if (at > before) {
      this.newest.set(id, at)
      this.older.delete(id)
    }
  }
  /** Opens what `memory` made. A vault that got new keys starts over. */
  private async recall(text: string | null | undefined): Promise<Seen | null> {
    return text ? this.metaBox.open(text.split('#')[0]!, 'seen').then((x) => JSON.parse(x) as Seen, () => null) : null
  }
  /** Compares the vault with what this device saw the last time. */
  async lookBack(text: string | null | undefined): Promise<void> {
    const seen = await this.recall(text)
    if (!seen) {
      // Only a copy from after the change of the keys can know the ones from before. Older versions did not write down their name.
      const before = this.data.settings.keysBefore ?? []
      const name = text?.split('#')[1]
      if (text && !(name ? before.includes(name) : before.length)) this.otherKeys = true
      return
    }
    if (this.seq < seen.seq) this.wentBack ??= seen.at
    this.learn(seen)
  }
  /** Notes items of which a newer copy was seen than the one we have. */
  private learn(seen: Seen): void {
    for (const [id, at] of Object.entries(seen.items)) {
      if (at <= (this.newest.get(id) ?? 0)) continue
      this.newest.set(id, at)
      if (this.records.has(id) && (this.saved.get(id) ?? 0) < at) this.older.add(id)
    }
  }
  /**
   * What to keep on this device for the next time, encrypted, so that nobody can read or change it there. After a warning,
   * that is what the server has now. `before` is what is kept already: another page may have seen more than this one.
   * Look at `isOlder` afterwards: when this page is further and still has an older copy of an item, the server went back.
   */
  async memory(before?: string | null): Promise<string> {
    const kept = before && !this.isOlder ? await this.recall(before) : null
    if (kept && kept.seq > this.seq) return before!
    if (kept) {
      this.learn(kept)
      if (this.isOlder) this.onOlder?.()
    }
    const items = [...(this.isOlder ? this.saved : this.newest)].sort((a, b) => b[1] - a[1]).slice(0, SEEN_ITEMS)
    return `${await this.metaBox.seal(JSON.stringify({ seq: this.seq, at: Date.now(), items: Object.fromEntries(items) } satisfies Seen), 'seen')}#${await keyName(this.keys.meta)}`
  }
  /** The owner knows why the vault is older, for example because a backup was put back. */
  acceptOlder(): void {
    this.older.clear()
    this.wentBack = null
    this.otherKeys = false
    this.newest = new Map(this.saved)
  }
  get isOlder(): boolean {
    return this.wentBack !== null || this.otherKeys || this.older.size > 0
  }

  /** `print` is the one of the encrypted value that belongs to it. */
  private sealMeta(id: string, data: Entity, print: string | undefined, after = 0): Promise<string> {
    // Always later than the copy before it, also when the clock of this device is behind.
    const sealedAt = Math.max(Date.now(), (this.newest.get(id) ?? 0) + 1, after)
    // With the time again, because a version from before 0.7.95 keeps what it does not know, also when it saves another value.
    return this.metaBox.seal(JSON.stringify({ ...data, sealedAt, sealed: print && [print, sealedAt] }), `meta/${id}`)
  }

  /** Applies all changes or none. Returns the ids in the order given. */
  async commit(changes: Change[]): Promise<string[]> {
    if (!changes.length) return []
    if (this.paused) await this.paused
    const ids: string[] = []
    const ops: WireOp[] = []
    const sent = new Map<string, Entity>()
    const prints = new Map<string, string | undefined>()
    // Opening and locking values takes a moment, in which a newer copy may arrive.
    const from = changes.map((c) => ('remove' in c ? c.rev : c.id ? (c.rev ?? ('id' in c.put && c.put.id === c.id ? (c.put as Rec).rev : this.records.get(c.id)?.rev)) : 0))
    for (const [i, c] of changes.entries()) {
      if ('remove' in c) {
        ids.push(c.remove)
        ops.push({ op: 'delete', id: c.remove, baseRev: c.rev ?? this.records.get(c.remove)?.rev ?? this.unreadable.get(c.remove) ?? 0, ...(c.live && { live: true as const }) })
        continue
      }
      const id = c.id ?? newId()
      ids.push(id)
      const data = bare(c.put)
      const op: WireOp = { op: 'put', id, baseRev: from[i] ?? 0, meta: '', ...(c.live && { live: true as const }) }
      if (c.secret !== undefined) {
        // An empty variable holds nothing that must be hidden, and everybody can see that it still needs a value.
        if (c.secret === null || (c.secret === '' && data.kind === 'secret')) {
          op.secret = null
          if (data.kind === 'secret') delete data.fp, delete data.checkedAt, delete data.works
        }
        else {
          // What the value says about itself is right. A date that somebody typed stays when it says nothing.
          if (data.kind === 'secret') data.expiresOn = endOfValue(c.secret) ?? data.expiresOn
          // What a service said was about the old value. A clock that is ahead must not make it newer than this one.
          if (data.kind === 'secret') delete data.checkedAt, delete data.works
          if (data.kind === 'secret') data.fp = c.secret.length >= 12 ? await fingerprint(this.secretKey, c.secret) : undefined
          op.secret = await this.box.seal(c.secret, `${lockFor(data.kind)}/${id}`)
        }
      }
      // Everything else that is saved about a variable may come from a form. This follows from the values it had.
      if (data.kind === 'secret') data.was = earlier(this.records.get(id), c.secret === undefined ? undefined : (data.fp ?? ''))
      prints.set(id, op.secret ? await printOf(op.secret) : op.secret === null ? undefined : this.prints.get(id))
      op.meta = await this.sealMeta(id, data, prints.get(id))
      ops.push(op)
      sent.set(id, data)
    }
    let revs: Record<string, number> | undefined
    try {
      ;({ revs } = await this.api.json<{ revs?: Record<string, number> }>('POST', '/batch', { ops }))
    } catch (e) {
      if (e instanceof ApiError && e.status && e.status < 500) throw e
      this.unsure = true
      if (!(await this.arrived(ops))) throw e
      this.unsure = false
      return ids
    }
    this.unsure = false
    // From here on it is saved. When reading it back fails, what was sent is used until the next sync.
    try {
      // A sync already in flight may have started before this write, so let it finish first.
      if (this.syncing) await this.syncing
      await this.sync()
    } catch {
      for (const [i, c] of changes.entries()) {
        const { id, baseRev } = ops[i]!
        const print = prints.get(id)
        if (print) this.prints.set(id, print)
        else this.prints.delete(id)
        if ('remove' in c) this.records.delete(id)
        else this.records.set(id, { ...sent.get(id)!, id, rev: revs?.[id] ?? baseRev + 1, updatedAt: Date.now(), hasSecret: c.secret === undefined ? !!this.records.get(id)?.hasSecret : ops[i]!.op === 'put' && !!(ops[i] as { secret?: string | null }).secret } as Rec)
      }
      this.cached = null
    }
    return ids
  }

  /** Whether changes were saved although the answer got lost. No two are ever encrypted to the same text, and all of one batch are saved or none. */
  private async arrived(ops: WireOp[]): Promise<boolean> {
    const metas = new Set(ops.flatMap((o) => (o.op === 'put' ? [o.meta] : [])))
    try {
      if (this.syncing) await this.syncing
      const sought = (this.sought = { metas, found: false })
      await this.sync()
      return metas.size ? sought.found : ops.every((o) => !this.records.has(o.id))
    } catch {
      return false
    } finally {
      this.sought = null
    }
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

  /** Decrypts secret values. Each read is written to the activity log on the server. One that does not open is an error, unless there is a list to note it in. */
  async readSecrets(ids: string[], damaged?: string[]): Promise<Map<string, string>> {
    const box = this.box
    const out = new Map<string, string>()
    const got = new Map<string, string>()
    const read = async (ids: string[]) => {
      for (let i = 0; i < ids.length; i += 500) {
        const res = await this.api.json<Record<string, string>>('POST', '/secrets/read', { ids: ids.slice(i, i + 500) })
        await Promise.all(Object.entries(res).map(async ([id, ct]) => {
          const r = this.records.get(id)
          got.set(id, await printOf(ct))
          const value = await box.open(ct, `${lockFor(r?.kind)}/${id}`).catch(() => {
            if (damaged) return void damaged.push(id)
            throw new Error(`The value of ${r?.kind === 'secret' ? r.key : r?.kind === 'connection' ? r.name : 'one item'} is damaged. Open it in Vibehangar and bring back an earlier version.`)
          })
          if (value !== undefined) out.set(id, value)
        }))
      }
    }
    /** Values that are not the ones these items were saved with. */
    const wrong = async (ids: Iterable<string>) => (await Promise.all([...ids].map(async (id) => {
      const r = this.records.get(id)
      if (r && this.prints.has(id)) return this.prints.get(id) !== got.get(id) && !damaged?.includes(id) ? [id] : []
      return r?.kind === 'secret' && r.fp && out.has(id) && (await fingerprint(this.secretKey, out.get(id)!)) !== r.fp ? [id] : []
    }))).flat()
    await read(ids)
    let odd = await wrong(ids)
    if (odd.length) {
      // Somebody may have changed it this very moment, so the item and its value are asked for once more.
      await this.sync()
      await read(odd)
      odd = await wrong(odd)
      // Still handed out: it may be the only copy there is. But nobody uses it without knowing.
      for (const id of odd) this.older.add(id)
      if (odd.length) this.onOlder?.()
    }
    return out
  }

  /**
   * Whether a value is saved somewhere, now or as an earlier version of this variable. Short ones leave no fingerprint: when
   * an earlier version was short too, this may be it. With `sure` that is not enough.
   */
  async hasValue(value: string, id?: string, sure = false): Promise<boolean> {
    const fp = value.length >= 12 ? await fingerprint(this.secretKey, value) : ''
    const r = id ? this.records.get(id) : undefined
    return (!!fp && this.data.secrets.some((s) => s.fp === fp)) || (r?.kind === 'secret' && !!r.was?.includes(fp) && !(sure && !fp))
  }

  /** The token of a connected account. `old` means that it has to be saved again, to get its own lock. */
  async readToken(id: string): Promise<{ token?: string; old: boolean }> {
    const read = async () => {
      const sealed = (await this.api.json<Record<string, string>>('POST', '/secrets/read', { ids: [id] }))[id]
      const right = this.prints.get(id)
      return { sealed, odd: !!right && right !== (sealed && (await printOf(sealed))) }
    }
    let { sealed, odd } = await read()
    // As in readSecrets: somebody may have replaced it this very moment.
    if (odd) await this.sync(), ({ sealed, odd } = await read())
    if (odd) this.older.add(id), this.onOlder?.()
    if (!sealed) return { old: false }
    const token = await this.box.open(sealed, `connection/${id}`).catch(() => null)
    if (token !== null) return { token, old: false }
    if ((this.records.get(id)?.updatedAt ?? Infinity) > OLD_TOKENS_UNTIL) return { old: false }
    return { token: await this.box.open(sealed, `secret/${id}`).catch(() => undefined), old: true }
  }

  async uploadFile(entry: Omit<Extract<Entity, { kind: 'file' }>, 'kind' | 'size'>, content: Bytes): Promise<string> {
    const id = newId()
    for (;;) {
      if (this.paused) await this.paused
      const { box } = this
      await this.api.putBytes(`/files/${id}`, await box.sealBytes(content, `file/${id}`))
      if (this.paused) await this.paused
      if (this.box === box) break
      // The vault got new keys in the meantime. A file that no item names yet did not come along, so it is sent once more.
    }
    await this.commit([{ id, put: { kind: 'file', size: content.length, ...entry, expiresOn: endOfFile(content) ?? entry.expiresOn } }])
    return id
  }
  async downloadFile(id: string): Promise<Bytes> {
    return this.box.openBytes(await this.api.getBytes(`/files/${id}`), `file/${id}`)
  }

  private async openMeta(id: string, meta: string): Promise<{ data: Entity; at?: number; print?: string }> {
    const { sealedAt, sealed, ...raw } = JSON.parse(await this.metaBox.open(meta, `meta/${id}`)) as { sealedAt?: unknown; sealed?: unknown }
    const at = Number.isFinite(sealedAt) ? (sealedAt as number) : undefined
    return { data: mend(raw), at, print: Array.isArray(sealed) && typeof sealed[0] === 'string' && sealed[1] === at ? sealed[0] : undefined }
  }
  async openRevision(r: { recordId: string; meta: string }): Promise<Entity> {
    return (await this.openMeta(r.recordId, r.meta)).data
  }
  /** Brings back earlier versions. Each is sealed again with the time of now, so that no device takes it for an old copy. */
  async restore(versions: Pick<Revision, 'recordId' | 'rev' | 'meta'>[]): Promise<void> {
    // Another device may have changed one a moment ago. What is saved here has to be later than that.
    await this.sync()
    const items = await Promise.all(versions.map(async (r) => {
      const { data, at, print } = await this.openMeta(r.recordId, r.meta)
      // Other devices count one that was deleted as a little newer. This device may never have seen it, and its clock may be behind.
      return { id: r.recordId, rev: r.rev, meta: await this.sealMeta(r.recordId, data, print, (at ?? 0) + 2) }
    }))
    await this.api.json('POST', '/revisions/restore', { items })
    await this.sync()
  }

  /** Brings back the last version that opens of every unreadable item. One that never opened goes to the trash. Only for the owner. */
  async repair(): Promise<{ restored: number; removed: number }> {
    const items: Revision[] = []
    const gone: Change[] = []
    for (const id of this.unreadable.keys()) {
      let good: Revision | undefined
      for (const r of await this.api.json<Revision[]>('GET', `/revisions?id=${id}`)) if (!good && (await this.openRevision(r).catch(() => null))) good = r
      if (good) items.push(good)
      else gone.push({ remove: id })
    }
    if (items.length) await this.restore(items)
    await this.commit(gone)
    return { restored: items.length, removed: gone.length }
  }
}
