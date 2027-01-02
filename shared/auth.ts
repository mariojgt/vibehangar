import { argon2id } from 'hash-wasm'
import { Api, ApiError, type SessionInfo, type SetupBody, type Status, type Scopes } from './api.ts'
import {
  assertKdf, browserKeyOff, DEFAULT_KDF, fromB64, mixBrowserKey, newBrowserKey, newRecoveryKey, newToken, newVaultKeys, openBrowserKey, randomBytes, recoveryKeyBytes,
  sealBrowserKey, splitSecret, toB64, unwrapKeys, wrapKeys, type Bytes, type KdfParams, type WrappedKeys,
} from './crypto.ts'
import { Vault } from './vault.ts'

/** Owner sign-in. Only the browser (and the demo script) needs this; tokens skip the password. */

const OWNER: Scopes = { write: true, secrets: 'reveal' }

async function stretch(password: string, salt: string, k: KdfParams): Promise<Bytes> {
  assertKdf(k)
  const out = await argon2id({
    password: password.normalize('NFKC'), salt: fromB64(salt), memorySize: k.memoryKiB, iterations: k.iterations,
    parallelism: k.parallelism, hashLength: 32, outputType: 'binary',
  })
  return new Uint8Array(out)
}
export async function fromPassword(password: string, salt: string, k: KdfParams, browserKey?: Bytes | null) {
  const stretched = await stretch(password, salt, k)
  return splitSecret(browserKey ? await mixBrowserKey(stretched, browserKey) : stretched, 'password')
}
/** The key this browser kept, unless the owner turned that off on another device. */
const stillOn = async (key: Bytes | undefined, off: string | undefined): Promise<Bytes | undefined> => (key && off && off === (await browserKeyOff(key)) ? undefined : key)

export const getStatus = (base = '') => new Api(base).json<Status>('GET', '/status')

export async function createVault(base: string, setupCode: string, password: string, terms?: string): Promise<{ vault: Vault; recoveryKey: string }> {
  const keys = newVaultKeys()
  const recoveryKey = newRecoveryKey()
  const salt = toB64(randomBytes(16))
  const pw = await fromPassword(password, salt, DEFAULT_KDF)
  const rec = await splitSecret(recoveryKeyBytes(recoveryKey), 'recovery')
  const body: SetupBody = {
    setupCode, kdf: DEFAULT_KDF, salt, passwordAuth: pw.auth, recoveryAuth: rec.auth,
    passwordKeys: await wrapKeys(keys, pw.wrapKey, 'password'), recoveryKeys: await wrapKeys(keys, rec.wrapKey, 'recovery'), terms,
  }
  const { session } = await new Api(base).json<{ session: string }>('POST', '/setup', body).catch(async (e: unknown) => {
    // The vault can be there although its answer got lost on the way. Only this try knows the salt, so this also proves that the recovery key is the right one.
    if (e instanceof ApiError && e.status === 0) return new Api(base).json<{ session: string }>('POST', '/login', { method: 'password', auth: pw.auth }).catch(() => Promise.reject(e))
    // From an earlier try, which had another recovery key.
    if (e instanceof ApiError && e.status === 409 && (await unlock(base, password).catch(() => null)))
      throw new Error('Your vault was already created, but the answer got lost on the way. Reload this page, sign in with your password, and make a new recovery key in Settings.')
    throw e
  })
  const vault = new Vault(new Api(base, session), keys, OWNER)
  vault.terms = terms ?? null
  return { vault, recoveryKey }
}

interface LoginAnswer { session: string; wrong?: number; stopped?: number; terms?: string | null; keys: WrappedKeys; browserKey?: string }
type Method = 'password' | 'recovery' | 'passkey'
const login = async (base: string, method: Method, auth: string, wrapKey: Bytes, { id, ...second }: { id?: string } & Second = {}): Promise<Vault> =>
  opened(base, await new Api(base).json<LoginAnswer>('POST', '/login', { method, auth, id, ...second }), method, wrapKey, id)

async function opened(base: string, res: LoginAnswer, method: Method, wrapKey: Bytes, id?: string): Promise<Vault> {
  const vault = new Vault(new Api(base, res.session), await unwrapKeys(res.keys, wrapKey, id ? `passkey:${id}` : method), OWNER)
  vault.wrongTries = res.wrong ?? 0
  vault.stoppedTries = res.stopped ?? 0
  vault.terms = res.terms ?? null
  vault.browserKey = res.browserKey ? await openBrowserKey(vault.keys.secret!, res.browserKey).catch(() => undefined) : null
  await vault.sync()
  return vault
}

/** For a vault that asks for more than the password: a code from the phone, and what this browser wants to show instead of one from then on. */
export interface Second {
  code?: string
  device?: string
}

/** `browserKey` is what this browser kept, when it was told to. */
export async function unlock(base: string, password: string, second?: Second, browserKey?: Bytes): Promise<Vault> {
  const s = await getStatus(base)
  if (!s.initialized) throw new Error('This Vibehangar is not set up yet.')
  const { auth, wrapKey } = await fromPassword(password, s.salt!, s.kdf!, await stillOn(browserKey, s.browserOff))
  return login(base, 'password', auth, wrapKey, second)
}
/**
 * For a browser that does not have the key that belongs to the password yet. The recovery key gets it out of the
 * vault, and then the password has to be right as well.
 */
export const unlockNewBrowser = async (base: string, password: string, recoveryKey: string, second?: Second): Promise<Vault> => withPassword(await unlockWithRecovery(base, recoveryKey), password, second)
export async function signInNewBrowser(front: string, username: string, password: string, recoveryKey: string, second?: Second): Promise<{ vault: Vault; path: string }> {
  const { vault, path } = await signIn(front, username, { recoveryKey })
  return { vault: await withPassword(vault, password, second), path }
}
async function withPassword(by: Vault, password: string, second?: Second): Promise<Vault> {
  try {
    return await unlock(by.api.base, password, second, by.browserKey ?? undefined)
  } finally {
    // That sign-in may do more than this one needs, such as choosing a new password.
    await by.api.json('POST', '/logout').catch(() => {})
  }
}

/** How somebody shows who they are on a server with many vaults. */
export type Proof = { password: string; browserKey?: Bytes } & Second | { recoveryKey: string } | { passkey: { id: string; secret: Bytes } }
/** Signs in with a username. The server only says where the vault is when the rest is right as well. */
export async function signIn(front: string, username: string, by: Proof): Promise<{ vault: Vault; path: string }> {
  const api = new Api(front)
  const method: Method = 'password' in by ? 'password' : 'recoveryKey' in by ? 'recovery' : 'passkey'
  let keys: { auth: string; wrapKey: Bytes }
  if ('password' in by) {
    const s = await api.json<{ salt: string; kdf: KdfParams; browserOff?: string }>('POST', '/salt', { login: username })
    keys = await fromPassword(by.password, s.salt, s.kdf, await stillOn(by.browserKey, s.browserOff))
  } else keys = await splitSecret('recoveryKey' in by ? recoveryKeyBytes(by.recoveryKey) : by.passkey.secret, method)
  const id = 'passkey' in by ? by.passkey.id : undefined
  const res = await api.json<LoginAnswer & { path: string }>('POST', '/login', { login: username, method, auth: keys.auth, id, ...('password' in by && { code: by.code, device: by.device }) })
  if (!/^\/v\/[a-z0-9-]+\/$/.test(res.path)) throw new Error('The server answered with an address that is not a vault.')
  return { vault: await opened(front + res.path.slice(0, -1), res, method, keys.wrapKey, id), path: res.path }
}

export async function unlockWithRecovery(base: string, recoveryKey: string): Promise<Vault> {
  const { auth, wrapKey } = await splitSecret(recoveryKeyBytes(recoveryKey), 'recovery')
  return login(base, 'recovery', auth, wrapKey)
}

/** The secret comes from the device that holds the passkey, and only for this website. */
export async function unlockWithPasskey(base: string, id: string, secret: Bytes): Promise<Vault> {
  const { auth, wrapKey } = await splitSecret(secret, 'passkey')
  return login(base, 'passkey', auth, wrapKey, { id })
}

/** `proof` is the password's, so that an open page is not enough to add a second way in. */
export async function addPasskey(vault: Vault, proof: string | undefined, name: string, id: string, secret: Bytes): Promise<void> {
  const { auth, wrapKey } = await splitSecret(secret, 'passkey')
  await vault.api.json('POST', '/passkeys', { currentAuth: proof, id, name, auth, keys: await wrapKeys(vault.keys, wrapKey, `passkey:${id}`) })
}

/** From now on a browser that is new here needs a code as well. `code` shows that the phone has the secret. */
export async function turnOnSecond(vault: Vault, password: string, secret: string, { code, device }: Second): Promise<void> {
  await vault.api.json('POST', '/second', { currentAuth: await passwordProof(vault, password), secret, code, device })
}
export const turnOffSecond = async (vault: Vault, password: string): Promise<unknown> => vault.api.json('POST', '/second/off', { currentAuth: await passwordProof(vault, password) })

/** Shows the server that someone knows the password, without sending it. */
export async function passwordProof(vault: Vault, password: string): Promise<string> {
  const s = await getStatus(vault.api.base)
  return (await fromPassword(password, s.salt!, s.kdf!, vault.browserKey)).auth
}

/** `current` is not needed right after signing in with the recovery key. Other browsers have to give a code again, `device` does not. */
export async function changePassword(vault: Vault, current: string | null, next: string, device?: string): Promise<void> {
  await setPassword(vault, current, next, { device, key: vault.browserKey })
}
/**
 * Where the password works. `known`: only in browsers that have the key, which is this one until others get it.
 * Done again, it makes a new key, so all others are new again. `all`: everywhere.
 */
export async function setBrowsers(vault: Vault, password: string, where: 'known' | 'all', o: { device?: string; recoveryKey?: string } = {}): Promise<void> {
  const recoveryAuth = o.recoveryKey === undefined ? undefined : (await splitSecret(recoveryKeyBytes(o.recoveryKey), 'recovery')).auth
  await setPassword(vault, password, password, { device: o.device, key: where === 'known' ? newBrowserKey() : null, recoveryAuth })
}
async function setPassword(vault: Vault, current: string | null, next: string, o: { device?: string; key: Bytes | null | undefined; recoveryAuth?: string }): Promise<void> {
  const { api, browserKey: had } = vault
  const s = await getStatus(api.base)
  const currentAuth = current === null ? undefined : (await fromPassword(current, s.salt!, s.kdf!, had)).auth
  const salt = toB64(randomBytes(16))
  const { auth, wrapKey } = await fromPassword(next, salt, DEFAULT_KDF, o.key)
  await api.json('POST', '/password', {
    currentAuth, device: o.device, kdf: DEFAULT_KDF, salt, auth, keys: await wrapKeys(vault.keys, wrapKey, 'password'), recoveryAuth: o.recoveryAuth,
    browserKey: o.key ? await sealBrowserKey(vault.keys.secret!, o.key) : undefined, newKey: (o.key && o.key !== had) || undefined, browserOff: had && !o.key ? await browserKeyOff(had) : undefined,
  }).catch(async (e: unknown) => {
    // Only this try knows the salt, so when the vault has it, just the answer got lost.
    if (!(e instanceof ApiError) || e.status !== 0 || (await getStatus(api.base).catch(() => null))?.salt !== salt) throw e
  })
  vault.browserKey = o.key
}

export async function replaceRecoveryKey(vault: Vault, password: string): Promise<string> {
  const currentAuth = await passwordProof(vault, password)
  const key = newRecoveryKey()
  const { auth, wrapKey } = await splitSecret(recoveryKeyBytes(key), 'recovery')
  await vault.api.json('POST', '/recovery', { currentAuth, auth, keys: await wrapKeys(vault.keys, wrapKey, 'recovery') })
  return key
}

/** The vault keys are wrapped for this token only. Without secrets access, the secret key is simply not included. */
export async function createToken(vault: Vault, name: string, scopes: Scopes, expiresAt: number | null): Promise<string> {
  const t = newToken()
  const { auth, wrapKey } = await splitSecret(t.secret, 'token')
  const keys = { meta: vault.keys.meta, secret: scopes.secrets === 'none' ? null : vault.keys.secret }
  await vault.api.json('POST', '/tokens', { id: t.id, name, scopes, expiresAt, auth, keys: await wrapKeys(keys, wrapKey, `token:${t.id}`) })
  return t.token
}

/** A token for a program that makes backups. It gets no keys, so whoever finds it has the same as somebody who finds a backup. */
export async function createBackupToken(vault: Vault, name: string): Promise<string> {
  const t = newToken()
  const { auth } = await splitSecret(t.secret, 'token')
  await vault.api.json('POST', '/tokens', { id: t.id, name, scopes: { write: false, secrets: 'none', backup: true } satisfies Scopes, expiresAt: null, auth, keys: null })
  return t.token
}

export type { SessionInfo }
