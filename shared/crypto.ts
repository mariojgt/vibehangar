/**
 * All cryptography lives here and runs on the client (browser, CLI, MCP server).
 * The HTTP server never imports the encrypt/decrypt helpers: it only ever sees ciphertext.
 * Uses WebCrypto, which is available in both Node and browsers (browsers need HTTPS or localhost).
 */
export type Bytes = Uint8Array<ArrayBuffer>

/** Part of every key and every encrypted value. Changing it, even to the new name of the app, makes existing vaults unreadable. */
const LABEL = 'app-tracker/v1'

const te = new TextEncoder()
/** Gives back what went in, also a mark at the start that says which bytes come first. */
const td = new TextDecoder('utf-8', { ignoreBOM: true })

export const utf8 = (s: string): Bytes => te.encode(s) as Bytes
export const fromUtf8 = (b: Uint8Array): string => td.decode(b)

export function toB64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64(s: string): Bytes {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const hex = (b: ArrayBuffer | Bytes): string => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('')

export const randomBytes = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n))

export function newId(): string {
  return hex(randomBytes(10))
}

export async function hkdf(ikm: Bytes, info: string, length = 32): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const params = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(info) }
  return new Uint8Array(await crypto.subtle.deriveBits(params, key, length * 8))
}

const importAes = (raw: Bytes) =>
  crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])

/**
 * AES-256-GCM box. `context` is authenticated but not stored, so a ciphertext moved to another
 * record, or from the secret slot to the metadata slot, fails to decrypt.
 */
export class Box {
  private key: Promise<CryptoKey>
  constructor(raw: Bytes) {
    this.key = importAes(raw)
  }
  async sealBytes(plain: Bytes, context: string): Promise<Bytes> {
    const iv = randomBytes(12)
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: utf8(`${LABEL}/${context}`) },
      await this.key,
      plain,
    )
    const out = new Uint8Array(12 + ct.byteLength)
    out.set(iv)
    out.set(new Uint8Array(ct), 12)
    return out
  }
  async openBytes(box: Bytes, context: string): Promise<Bytes> {
    try {
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: box.slice(0, 12), additionalData: utf8(`${LABEL}/${context}`) },
        await this.key,
        box.slice(12),
      )
      return new Uint8Array(plain)
    } catch {
      throw new Error('Could not decrypt: wrong key, or the data was changed.')
    }
  }
  seal(plain: string, context: string): Promise<string> {
    return this.sealRaw(utf8(plain), context)
  }
  async open(box: string, context: string): Promise<string> {
    return fromUtf8(await this.openRaw(box, context))
  }
  /** The same for what may be no text at all. */
  async sealRaw(plain: Bytes, context: string): Promise<string> {
    return `v1.${toB64(await this.sealBytes(plain, context))}`
  }
  async openRaw(box: string, context: string): Promise<Bytes> {
    if (!box.startsWith('v1.')) throw new Error('Unknown ciphertext version.')
    return this.openBytes(fromB64(box.slice(3)), context)
  }
}

/** `meta` unlocks names, domains, costs, key names. `secret` unlocks values and files. */
export interface VaultKeys {
  meta: Bytes
  secret: Bytes | null
}
export interface WrappedKeys {
  meta: string
  secret: string | null
}

export const newVaultKeys = (): { meta: Bytes; secret: Bytes } => ({
  meta: randomBytes(32),
  secret: randomBytes(32),
})

export async function wrapKeys(keys: VaultKeys, wrapKey: Bytes, holder: string): Promise<WrappedKeys> {
  const box = new Box(wrapKey)
  return {
    meta: `v1.${toB64(await box.sealBytes(keys.meta, `wrap/meta/${holder}`))}`,
    secret: keys.secret ? `v1.${toB64(await box.sealBytes(keys.secret, `wrap/secret/${holder}`))}` : null,
  }
}

export async function unwrapKeys(w: WrappedKeys, wrapKey: Bytes, holder: string): Promise<VaultKeys> {
  const box = new Box(wrapKey)
  return {
    meta: await box.openBytes(fromB64(w.meta.slice(3)), `wrap/meta/${holder}`),
    secret: w.secret ? await box.openBytes(fromB64(w.secret.slice(3)), `wrap/secret/${holder}`) : null,
  }
}

/** Splits one high-entropy secret into a value the server may see and a key it may not. */
export async function splitSecret(ikm: Bytes, purpose: 'password' | 'recovery' | 'token' | 'passkey') {
  return {
    auth: toB64(await hkdf(ikm, `${LABEL}/${purpose}/auth`)),
    wrapKey: await hkdf(ikm, `${LABEL}/${purpose}/wrap`),
  }
}

// ---------------------------------------------------------------- browser key

/**
 * 256 random bits that browsers of the owner keep and that are mixed into the master password. Without them nobody can
 * try passwords against a stolen database or backup. The server only gets this key sealed with the vault's own.
 */
export const newBrowserKey = (): Bytes => randomBytes(32)
export const mixBrowserKey = (stretched: Bytes, key: Bytes): Promise<Bytes> => {
  const both = new Uint8Array(stretched.length + key.length)
  both.set(stretched)
  both.set(key, stretched.length)
  return hkdf(both, `${LABEL}/password+browser`)
}
export const sealBrowserKey = (secretKey: Bytes, key: Bytes): Promise<string> => new Box(secretKey).sealRaw(key, 'browser-key')
export const openBrowserKey = (secretKey: Bytes, sealed: string): Promise<Bytes> => new Box(secretKey).openRaw(sealed, 'browser-key')
/** Shows a browser with this key that the owner turned it off. Only somebody who had the key can make it, so a server cannot talk a browser out of using it. */
export const browserKeyOff = async (key: Bytes): Promise<string> => toB64(await hkdf(key, `${LABEL}/browser-key/off`))

// ---------------------------------------------------------------- master password

export interface KdfParams {
  name: 'argon2id'
  memoryKiB: number
  iterations: number
  parallelism: number
}
export const DEFAULT_KDF: KdfParams = { name: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 }

/** The server hands out the KDF settings at login, so refuse settings weak enough to help an attacker. */
export function assertKdf(k: KdfParams): void {
  if (k.name !== 'argon2id' || k.memoryKiB < 19456 || k.iterations < 2 || k.memoryKiB > 1048576 || k.iterations > 20)
    throw new Error('The server sent unsafe password settings. Refusing to continue.')
}

// ---------------------------------------------------------------- recovery key

const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** 160 random bits as 8 groups of 4 characters, without look-alikes such as 0/O and 1/I. */
export function newRecoveryKey(): string {
  return Array.from(randomBytes(32), (b) => B32[b & 31])
    .join('')
    .replace(/(.{4})(?=.)/g, '$1-')
}
export function recoveryKeyBytes(key: string): Bytes {
  const clean = key.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (clean.length !== 32 || [...clean].some((c) => !B32.includes(c)))
    throw new Error('That is not a valid recovery key. It has 32 letters and numbers.')
  return utf8(clean)
}

// ---------------------------------------------------------------- access tokens

export function newToken(): { id: string; secret: Bytes; token: string } {
  const id = newId()
  const secret = randomBytes(32)
  return { id, secret, token: `vhgr_${id}_${toB64(secret)}` }
}
/** Tokens made before the app was renamed start with apptrk_ and still work. */
export function parseToken(token: string): { id: string; secret: Bytes } {
  const m = /^(?:vhgr|apptrk)_([0-9a-f]{20})_([A-Za-z0-9_-]{43})$/.exec(token.trim())
  if (!m) throw new Error('That does not look like a Vibehangar token (vhgr_...).')
  return { id: m[1]!, secret: fromB64(m[2]!) }
}

/** Tells keys apart without saying anything about them. */
export const keyName = async (key: Bytes): Promise<string> => toB64((await hkdf(key, `${LABEL}/name`)).slice(0, 12))
/** Tells two encrypted texts apart. It says nothing about what is inside, because no two are ever encrypted to the same one. */
export const printOf = async (sealed: string): Promise<string> => toB64(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(sealed))).slice(0, 12))

/** Keyed fingerprint: lets the UI spot one key reused in several apps without storing the key. */
export async function fingerprint(secretKey: Bytes, value: string): Promise<string> {
  const raw = await hkdf(secretKey, `${LABEL}/fingerprint`)
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toB64(new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8(value))).slice(0, 12))
}
