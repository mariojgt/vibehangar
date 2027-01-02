import type { Data, Icon, Rec } from './model.ts'
import type { Vault } from './vault.ts'

/**
 * The picture of an app. It is kept in the vault itself, as a data address, so it is encrypted like the rest, and
 * showing it asks no other website for anything.
 */

/** 128 pixels is sharp at every size that is shown. A picture of that size is rarely larger than this. */
export const ICON_SIDE = 128
const MAX_BYTES = 24 * 1024
const TOO_SMALL = 32

const DATA = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml|x-icon);base64,[A-Za-z0-9+/]+={0,2}$/
/** What may be shown as a picture. Anyone with a token can save anything, such as the address of a website that wants to know who looks. */
export const isPicture = (s: string): boolean => s.length < MAX_BYTES * 1.5 && DATA.test(s)

const starts = (b: Uint8Array, ...want: number[]) => want.every((x, i) => b[i] === x)
/** What kind of picture a file is, by how it begins. */
export function typeOf(b: Uint8Array): string | undefined {
  if (starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png'
  if (starts(b, 0xff, 0xd8, 0xff)) return 'jpeg'
  if (starts(b, 0x47, 0x49, 0x46, 0x38)) return 'gif'
  if (starts(b, 0x52, 0x49, 0x46, 0x46) && starts(b.subarray(8), 0x57, 0x45, 0x42, 0x50)) return 'webp'
  if (starts(b, 0, 0, 1, 0)) return 'x-icon'
  const text = new TextDecoder().decode(b.subarray(0, 4096)).trimStart()
  return text.startsWith('<') && /<svg[\s>]/i.test(text) && !/<html[\s>]/i.test(text) ? 'svg+xml' : undefined
}
/** The longest side in pixels, where the start of the file says so. */
function sideOf(b: Uint8Array, type: string): number | undefined {
  const at = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (type === 'png' && b.length > 24) return Math.max(at.getUint32(16), at.getUint32(20))
  // In this format 0 stands for 256.
  if (type === 'x-icon') return Math.max(0, ...Array.from({ length: at.getUint16(4, true) }, (_, i) => (6 + i * 16 < b.length ? b[6 + i * 16] || 256 : 0)))
  return undefined
}

/** A file as a picture that can be saved. 'large' when it has to be made smaller first, and nothing when it is no picture that looks good. */
export function toPicture(b: Uint8Array): string | 'large' | undefined {
  const type = typeOf(b)
  if (!type || (sideOf(b, type) ?? TOO_SMALL) < TOO_SMALL) return undefined
  if (b.length > MAX_BYTES) return 'large'
  let raw = ''
  for (const x of b) raw += String.fromCharCode(x)
  return `data:image/${type};base64,${btoa(raw)}`
}

/** The logos that Next.js and Tauri put into every new project (SHA-256). The letter of an app says more than those. */
const STARTERS = ['c28fdd2a4f31e2dc64f653962286da5c82a4cdfc518b242d32812c624e9a19a4', '6413bfe9d546e5225fc9256a0ecec48df3a1272ea4bdc91c15b8e000222a95d3']
export async function isStarter(b: Uint8Array<ArrayBuffer>): Promise<boolean> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', b))
  return STARTERS.includes([...sum].map((x) => x.toString(16).padStart(2, '0')).join(''))
}

export const iconOf = (d: Data, appId: string | undefined): Rec<Icon> | undefined => (appId ? d.icons.find((x) => x.appId === appId) : undefined)
/** The picture to show. Nothing when the app has none, or when its owner wants the letter. */
export const pictureOf = (d: Data, appId: string | undefined): string | undefined => iconOf(d, appId)?.image || undefined

/** Saves the picture of an app. An empty one means the letter, and a scan leaves that alone. `from` is the file or address it was found at. */
export async function saveIcon(vault: Vault, appId: string, image: string, from?: string): Promise<void> {
  if (image && !isPicture(image)) throw new Error('That is not a picture that can be used as an icon.')
  const had = iconOf(vault.data, appId)
  if (had ? had.image === image && had.from === from : !image) return
  await vault.commit([{ id: had?.id, put: { kind: 'icon', appId, image, from } }])
}
