/** Codes from an authenticator app, as in RFC 6238: a secret that the phone and the server both know, and the time. */

import { QR_ROOM } from './qr.ts'

export const CODE_SECONDS = 30
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** 20 random bytes as 32 letters, which every authenticator app can take. */
export const newCodeSecret = (): string => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => LETTERS[b & 31]).join('')

export function secretBytes(secret: unknown): Uint8Array<ArrayBuffer> | undefined {
  if (typeof secret !== 'string' || !/^[A-Z2-7]{32}$/.test(secret)) return undefined
  const out = new Uint8Array(20)
  let bits = 0
  let n = 0
  let at = 0
  for (const c of secret) {
    bits = ((bits << 5) | LETTERS.indexOf(c)) & 0xfff
    n += 5
    if (n >= 8) out[at++] = (bits >> (n -= 8)) & 255
  }
  return out
}

/** What a browser makes up when it gives a code, and shows instead of one for a while. */
export const newDevice = (): string => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')

/** What the picture with the squares says. The app shows `name` next to the code. A long one is cut, so that it fits into the picture. */
export function codeLink(secret: string, name: string): string {
  const letters = [...name.toWellFormed()]
  const link = () => `otpauth://totp/${encodeURIComponent(`Vibehangar:${letters.join('')}`)}?secret=${secret}&issuer=Vibehangar`
  while (link().length > QR_ROOM) letters.pop()
  return link()
}
