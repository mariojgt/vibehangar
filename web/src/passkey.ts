import { Api } from '../../shared/api.ts'
import { addPasskey, passwordProof, unlockWithPasskey } from '../../shared/auth.ts'
import { fromB64, randomBytes, utf8, type Bytes } from '../../shared/crypto.ts'
import type { Vault } from '../../shared/vault.ts'
import { BASE } from './store.ts'

/**
 * Opening the vault with a fingerprint, a face or a security key. The device makes a secret for this website out of the
 * passkey (the "prf" extension), and that secret unwraps the vault keys here in the browser, as the password does.
 */

/** Browsers do not allow passkeys on an address that is only numbers. */
export const canUsePasskeys = (): boolean => 'PublicKeyCredential' in window && !/^[\d.]+$|:/.test(location.hostname)

const HERE = `passkey ${BASE || '/'}`
/** The passkey of this browser, so that it does not have to ask which one. */
export const passkeyHere = {
  get: () => localStorage.getItem(HERE),
  set: (id: string) => localStorage.setItem(HERE, id),
  clear: () => localStorage.removeItem(HERE),
}

const url64 = (b: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const raw = (id: string): Bytes => fromB64(id.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(id.length / 4) * 4, '='))
const extensions = (): AuthenticationExtensionsClientInputs => ({ prf: { eval: { first: utf8('vibehangar/passkey/v1') } } })
const secretOf = (c: PublicKeyCredential): Bytes | undefined => {
  const s = c.getClientExtensionResults().prf?.results?.first
  return s && new Uint8Array((ArrayBuffer.isView(s) ? s.buffer.slice(s.byteOffset, s.byteOffset + s.byteLength) : s) as ArrayBuffer)
}
const NO = 'This device or browser cannot open an encrypted vault with a passkey. Try another browser, or keep using your password.'

/** Browsers say the same for "cancelled", "took too long" and "no passkey here". */
const plain = (e: unknown): Error => (e instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(e.name) ? new Error('The passkey was not used. Try again, or use your password.') : e instanceof DOMException && e.name === 'InvalidStateError' ? new Error('This device already has a passkey for this vault.') : e instanceof Error ? e : new Error(String(e)))

async function ask(id?: string): Promise<{ id: string; secret: Bytes }> {
  const c = (await navigator.credentials.get({
    publicKey: { challenge: randomBytes(32), userVerification: 'required', allowCredentials: id ? [{ type: 'public-key', id: raw(id) }] : [], extensions: extensions() },
  })) as PublicKeyCredential | null
  const secret = c && secretOf(c)
  if (!secret) throw new Error(NO)
  return { id: url64(c.rawId), secret }
}

export async function openWithPasskey(): Promise<Vault> {
  const here = passkeyHere.get()
  const { id, secret } = await ask(here ?? undefined).catch((e: unknown) => Promise.reject(plain(e)))
  try {
    const v = await unlockWithPasskey(BASE, id, secret)
    passkeyHere.set(id)
    return v
  } catch (e) {
    // Removed meanwhile. The next try offers all passkeys again.
    if (id === here) passkeyHere.clear()
    throw e
  }
}

/** Made on the device, but not added yet: some browsers only hand out the secret when they are asked a second time. */
let waiting: string | null = null

export async function makePasskey(vault: Vault, password: string, name: string, who: string, have: string[]): Promise<void> {
  const proof = await passwordProof(vault, password)
  await new Api(BASE, vault.api.auth).json('POST', '/passkeys/check', { currentAuth: proof })
  let secret: Bytes | undefined
  try {
    if (!waiting) {
      const c = (await navigator.credentials.create({
        publicKey: {
          rp: { name: 'Vibehangar' },
          user: { id: randomBytes(16), name: who, displayName: who },
          challenge: randomBytes(32),
          pubKeyCredParams: [-7, -8, -257].map((alg) => ({ type: 'public-key', alg })),
          authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
          excludeCredentials: have.map((id) => ({ type: 'public-key', id: raw(id) })),
          extensions: extensions(),
        },
      })) as PublicKeyCredential | null
      if (!c || !c.getClientExtensionResults().prf?.enabled) throw new Error(NO)
      waiting = url64(c.rawId)
      secret = secretOf(c)
    }
    secret ??= (await ask(waiting)).secret
  } catch (e) {
    throw waiting && e instanceof DOMException ? new Error('Almost done. Press the button once more and confirm again.') : plain(e)
  }
  await addPasskey(vault, proof, name, waiting, secret)
  passkeyHere.set(waiting)
  waiting = null
}

/** A name to recognise the device by, such as "Chrome on Mac". */
export function deviceName(): string {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const on = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return on ? `${browser} on ${on}` : browser
}
