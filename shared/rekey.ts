import { ApiError } from './api.ts'
import { fromPassword, getStatus } from './auth.ts'
import { Box, sealBrowserKey, fingerprint, fromUtf8, hex, keyName, newRecoveryKey, newVaultKeys, printOf, recoveryKeyBytes, splitSecret, toB64, unwrapKeys, utf8, wrapKeys, type Bytes, type WrappedKeys } from './crypto.ts'
import { SETTINGS_ID, type Settings } from './model.ts'
import type { Vault } from './vault.ts'

interface Row {
  n: number
  id: string
  rev: number
  meta: string
  secret: string | null
}

/**
 * Gives a vault new encryption keys, for when somebody may have the old ones: a stolen token, or an old copy of the
 * database together with an old password. Everything is encrypted again here, and the server swaps old and new in one
 * step at the very end. Until then nothing has changed. Returns the new recovery key, since the old one stops working.
 */
export async function changeLocks(vault: Vault, password: string, progress: (done: number) => void = () => {}): Promise<string> {
  const { api } = vault
  const old = vault.keys
  if (!old.secret) throw new Error('Only the owner can do this.')
  const s = await getStatus(api.base)
  const pw = await fromPassword(password, s.salt!, s.kdf!, vault.browserKey)
  const { rows: total, fileIds } = await api.json<{ rows: number; fileIds: string[] }>('POST', '/rekey/start', { currentAuth: pw.auth })

  const next = newVaultKeys()
  const from = { meta: new Box(old.meta), secret: new Box(old.secret) }
  const to = { meta: new Box(next.meta), secret: new Box(next.secret) }
  let done = 0
  const step = (n: number) => progress((done += n) / Math.max(1, total + fileIds.length * 20))

  const same = (a: Bytes, b: Bytes) => a.length === b.length && a.every((x, i) => x === b[i])
  /** Opens what was just closed, because a mistake here could not be undone later. */
  const again = async (box: Box, plain: Bytes, context: string) => {
    const sealed = await box.sealRaw(plain, context)
    if (!same(await box.openRaw(sealed, context), plain)) throw new Error('This device made a mistake while encrypting. Nothing was changed.')
    return sealed
  }
  /** Something damaged, which the old keys do not open either, moves along as it is. */
  const opened = (box: Box, sealed: string, context: string) => box.openRaw(sealed, context).catch(() => null)
  const oldName = await keyName(old.meta)
  const named = (x: Settings): Settings => ({ ...x, keysBefore: [...(x.keysBefore ?? []), oldName].slice(-50) })
  /** Writes the name into settings that look as they should. The rest is done after the change, because nothing odd in them may stop it. */
  const withName = (meta: string): string => {
    try {
      const text = JSON.stringify(named(JSON.parse(meta) as Settings))
      return text.length - meta.length < 60 ? text : meta
    } catch {
      return meta
    }
  }
  const renew = async (r: Row, current: boolean): Promise<[string, number, string, string | null]> => {
    let lock = `secret/${r.id}`
    let secret = r.secret === null ? null : await opened(from.secret, r.secret, lock)
    if (r.secret !== null && secret === null) secret = await opened(from.secret, r.secret, (lock = `connection/${r.id}`))
    const bytes = await opened(from.meta, r.meta, `meta/${r.id}`)
    let meta = bytes && fromUtf8(bytes)
    // A token can save what is no text. It moves along too, or one such item would keep the vault from ever getting new keys.
    const isText = !!bytes && same(utf8(meta!), bytes)
    if (!isText) meta = null
    // The fingerprint that tells equal values apart is made with the secret key too.
    const fp = meta && /"fp":"[\w-]{16}"/.exec(meta)
    if (fp) meta = meta!.replace(fp[0], `"fp":"${secret === null ? '' : await fingerprint(next.secret, fromUtf8(secret))}"`)
    // Those of earlier values cannot be made again without the values, and the old ones fit nothing any more.
    if (meta) meta = meta.replace(/,"was":\[(?:"[\w-]*",?)*\]/, '')
    // So that devices which saw the vault with the old keys know that this is no copy from before the change.
    if (meta && current && r.id === SETTINGS_ID) meta = withName(meta)
    const sealed = secret === null ? r.secret : await again(to.secret, secret, lock)
    // The value looks different from now on. What did not belong together before must not do so afterwards.
    const print = meta && /"sealed":\["([\w-]{16})"/.exec(meta)
    if (print && r.secret && sealed && print[1] === (await printOf(r.secret))) meta = meta!.replace(print[0], `"sealed":["${await printOf(sealed)}"`)
    return [r.id, r.rev, bytes ? await again(to.meta, meta === null ? bytes : utf8(meta), `meta/${r.id}`) : r.meta, sealed]
  }

  let finishing = false
  // Anything this page saves by itself in the meantime waits, and is then encrypted with the new keys.
  const go = vault.pause()
  try {
    for (const kind of ['records', 'revisions'])
      for (let after = 0; ; ) {
        const rows = await api.json<Row[]>('GET', `/rekey/${kind}?after=${after}`)
        if (!rows.length) break
        const ready = await Promise.all(rows.map((r) => renew(r, kind === 'records')))
        const { sha } = await api.json<{ sha: string }>('POST', `/rekey/${kind}`, { rows: ready.map(([id, rev, meta, secret]) => ({ id, rev, meta, secret })) })
        if (sha !== hex(await crypto.subtle.digest('SHA-256', utf8(JSON.stringify(ready))))) throw new Error('Part of it did not arrive unchanged. Nothing was changed.')
        after = rows.at(-1)!.n
        step(rows.length)
      }
    for (const id of fileIds) {
      const stored = await api.getBytes(`/rekey/files/${id}`)
      const plain = await from.secret.openBytes(stored, `file/${id}`).catch(() => null)
      await api.putBytes(`/rekey/files/${id}`, plain ? await to.secret.sealBytes(plain, `file/${id}`) : stored)
      step(20)
    }
    const recoveryKey = newRecoveryKey()
    const rec = await splitSecret(recoveryKeyBytes(recoveryKey), 'recovery')
    const passwordKeys = await wrapKeys(next, pw.wrapKey, 'password')
    const browserKey = vault.browserKey ? await sealBrowserKey(next.secret, vault.browserKey) : undefined
    finishing = true
    await api.json('POST', '/rekey/finish', { passwordKeys, browserKey, recoveryKeys: await wrapKeys(next, rec.wrapKey, 'recovery'), recoveryAuth: rec.auth }).catch(async (e: unknown) => {
      // When only the answer got lost, the vault has its new keys already. So ask, instead of guessing.
      const now = await api.json<{ keys: WrappedKeys }>('GET', '/session').catch(() => null)
      const keys = now && (await unwrapKeys(now.keys, pw.wrapKey, 'password').catch(() => null))
      if (!keys || toB64(keys.meta) !== toB64(next.meta)) throw e
    })
    // Done. Whatever happens from here on, the owner must get to see the new recovery key.
    await vault.useKeys(next).catch(() => {})
    go()
    // A vault without settings has nowhere to write the name of its old keys down yet.
    if (!vault.data.settings.keysBefore?.includes(oldName)) await vault.commit([{ id: SETTINGS_ID, put: named(vault.data.settings) }]).catch(() => {})
    return recoveryKey
  } catch (e) {
    await api.json('POST', '/rekey/cancel').catch(() => {})
    if (finishing && e instanceof ApiError && e.status === 0) throw new Error('The connection broke at the last step. Sign in again to see whether your vault has its new keys. Your password works either way.')
    throw e
  } finally {
    go()
  }
}
