import type { Entity } from './model.ts'

/** `3 apps`, and `1 app`. */
/** Whether version `a`, such as 0.7.130, is newer than `b`. */
export function isNewer(a: string | undefined, b: string): boolean {
  const [x, y] = [a ?? '', b].map((v) => v.split('.').map(Number))
  const i = [0, 1, 2].find((n) => (x![n] ?? 0) !== (y![n] ?? 0))
  return i !== undefined && (x![i] ?? 0) > (y![i] ?? 0)
}
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export const nameOf = (r: Entity | undefined): string | undefined => (!r ? undefined : r.kind === 'secret' ? r.key : r.kind === 'task' ? r.title : r.kind === 'settings' ? 'settings' : r.kind === 'live' ? `data from ${r.account}` : r.kind === 'icon' ? 'icon' : r.name)

/**
 * The name of a file or a package on one line, without letters that nobody can see. Somebody else may have chosen it,
 * to have it read as a request by an AI tool, or as an order to the terminal.
 */
export const plain = (name: string, max = 300): string => name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').slice(0, max)

/** What to tell people when the server came back with something older than `here` saw before. */
export function olderText(v: { older: Set<string>; wentBack: number | null; otherKeys?: boolean; get: (id: string) => Entity | undefined }, here: string): string {
  if (v.otherKeys) return `This vault has other encryption keys than the one ${here} saw at this address before. That is normal after you started a new vault here. If you did not, somebody may have put back a copy from before you changed the keys, which an old token or password still opens: do not use or save keys until you know why.`
  const names = [...v.older].map((id) => nameOf(v.get(id)) ?? 'a deleted item')
  const list = new Intl.ListFormat('en').format(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names)
  const what = v.wentBack !== null ? `The server sent an older copy of this vault than ${here} saw before${list && `, for example of ${list}`}.` : `The server sent an older or different copy of ${list} than ${here} saw before.`
  return `${what} That is normal after somebody put back a backup. If nobody did, the server may have been tampered with: do not use or save keys until you know why.`
}

/** A name to recognise a device by, such as "Chrome on Mac", from what its browser says about itself. Always one of these words, whatever it says. */
export function deviceName(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const on = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return on ? `${browser} on ${on}` : browser
}
