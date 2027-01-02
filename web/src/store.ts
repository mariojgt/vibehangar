import { useSyncExternalStore } from 'react'
import { ApiError } from '../../shared/api.ts'
import { fromB64, toB64, type Bytes } from '../../shared/crypto.ts'
import { EDITORS, type Editor } from '../../shared/editors.ts'
import { readAsking, type Asking } from '../../shared/handoff.ts'
import { SETTINGS_ID, type Data, type Settings } from '../../shared/model.ts'
import { plural } from '../../shared/text.ts'
import type { Vault } from '../../shared/vault.ts'

const baseNow = () => location.pathname.replace(/^\/+/, '/').replace(/\/[^/]*$/, '')
/** Where this vault is served: empty for a private server, /v/<address> on a hosted one. Never starts with two slashes, which would be another site. */
export let BASE = baseNow()

/** Set when this page comes from somebody's own copy of the code, and the vault is on another server. */
const ELSEWHERE = document.querySelector<HTMLMetaElement>('meta[name="vibehangar-server"]')?.content
export const isOwnCopy = !!ELSEWHERE
/** What the browser keeps belongs to the server of the vault. Several can take turns behind the same address on this computer. */
export let HERE = (ELSEWHERE ?? '') + BASE
const ACCOUNT = `account${ELSEWHERE ? `:${ELSEWHERE}` : ''}`
/** The address of this vault for other programs. */
export let ADDRESS = (ELSEWHERE ?? location.origin) + BASE

/** The top of a hosted server, where people sign in. */
export const FRONT = BASE.replace(/\/v\/[^/]+$/, '')
/** What `login` opens. It names no vault, so that it can be given to an AI. A copy of the page only knows one vault. */
export const SITE = location.origin + (ELSEWHERE ? BASE : FRONT)

interface Account {
  /** A username, or an email address on a server that asks for one. */
  login: string
  /** Empty when the vault has another address by now. */
  path: string
  /** Until there is a password. So somebody who left halfway can go on later. */
  setup?: string
}
/** Who used this browser last on a server with accounts, so next time the password is enough. */
export const account = {
  get(): Account | null {
    try {
      const a = JSON.parse(localStorage.getItem(ACCOUNT) ?? 'null') as (Account & { email?: string }) | null
      // Before version 0.7.112 it was called email.
      if (!a) return null
      // Before 0.7.114 the address could be the username.
      return { login: a.login ?? a.email ?? '', path: /^\/v\/[uk]-[a-z0-9]{20}\/$/.test(a.path) ? a.path : '', setup: a.setup }
    } catch {
      return null
    }
  },
  set: (login: string, path: string, setup?: string) => localStorage.setItem(ACCOUNT, JSON.stringify({ login, path, setup })),
  clear: () => localStorage.removeItem(ACCOUNT),
}
/** The account this page belongs to. */
export const accountHere = () => {
  const a = account.get()
  return a?.path && FRONT + a.path === `${BASE}/` ? a : null
}

/** From the page where everybody signs in to the vault of this account, without loading the page again. That would forget the password. */
export function enter(login: string, path: string): void {
  const old = `${FRONT}/v/${login}`
  history.replaceState(null, '', `${FRONT}${path}`)
  address = ''
  route = []
  BASE = baseNow()
  HERE = (ELSEWHERE ?? '') + BASE
  ADDRESS = (ELSEWHERE ?? location.origin) + BASE
  account.set(login, path)
  // What this browser kept for the vault when its address was the username.
  for (const kept of ['seen:', 'known:', 'steps:', 'passkey ', BROWSER]) {
    const value = localStorage.getItem(kept + old)
    if (value !== null && localStorage.getItem(kept + HERE) === null) localStorage.setItem(kept + HERE, value)
    localStorage.removeItem(kept + old)
  }
}

/** What this browser made up when it gave a code from the phone. It stands for the code for a month, and opens nothing without the password. */
const KNOWN = () => `known:${HERE}`
export const knownHere = {
  get: (): string | undefined => localStorage.getItem(KNOWN()) ?? undefined,
  set: (x: string) => localStorage.setItem(KNOWN(), x),
  clear: () => localStorage.removeItem(KNOWN()),
}

/** What this browser mixes into the password, when that only works in browsers that were used before. */
const BROWSER = 'browser-key:'
const readKey = (at: string): { key: Bytes; login?: string } | undefined => {
  try {
    const x = JSON.parse(localStorage.getItem(at) ?? 'null') as { key: string; login?: string } | null
    return x ? { key: fromB64(x.key), login: x.login } : undefined
  } catch {
    return undefined
  }
}
export const browserKeys = {
  here: (): Bytes | undefined => readKey(BROWSER + HERE)?.key,
  /** On the page where everybody signs in, which does not know yet where the vault is. */
  of: (login: string): Bytes | undefined =>
    Object.keys(localStorage).filter((k) => k.startsWith(`${BROWSER}${ELSEWHERE ?? ''}/`)).map(readKey).find((x) => x?.login?.toLowerCase() === login)?.key,
  /** Keeps the one of an open vault, or forgets it when that has none any more. */
  keep(v: Vault): void {
    if (v.browserKey === null) localStorage.removeItem(BROWSER + HERE)
    else if (v.browserKey) localStorage.setItem(BROWSER + HERE, JSON.stringify({ key: toB64(v.browserKey), login: accountHere()?.login }))
  },
  clear: (): void => localStorage.removeItem(BROWSER + HERE),
  possible(): boolean {
    try {
      localStorage.setItem(`${BROWSER}test`, '1')
      localStorage.removeItem(`${BROWSER}test`)
      return true
    } catch {
      return false
    }
  },
}

/** How new the vault was when this browser saw it last, so that an old copy is noticed. Encrypted with a key of the vault. */
const SEEN = () => `seen:${HERE}`
export const seen = {
  get: () => localStorage.getItem(SEEN()),
  async save(v: Vault | null): Promise<void> {
    if (!v || v.isOlder) return
    const text = await v.memory(seen.get())
    // Another tab saw something newer. What that one kept stays, so that the next sign-in knows too.
    if (v.isOlder) return
    try {
      localStorage.setItem(SEEN(), text)
    } catch {
      // No room, or not allowed. The vault works without it.
    }
  },
  clear: () => localStorage.removeItem(SEEN()),
}

/** The decrypted vault lives only in this module's memory. Locking or reloading drops it. */
let vault: Vault | null = null
let version = 0
const subs = new Set<() => void>()
const emit = () => {
  version++
  for (const f of subs) f()
}
/** Redraws after a change that did not go through `act`. */
export const redraw = emit
const subscribe = (f: () => void) => {
  subs.add(f)
  return () => void subs.delete(f)
}
const useVersion = () => useSyncExternalStore(subscribe, () => version)

export function useVaultOrNull(): Vault | null {
  useVersion()
  return vault
}
export function getVault(): Vault {
  if (!vault) throw new Error('Locked.')
  return vault
}
export function useData(): Data {
  useVersion()
  return getVault().data
}
export function openVault(v: Vault): void {
  vault = v
  whyLocked = ''
  lastActive = Date.now()
  try {
    browserKeys.keep(v)
  } catch {
    // No room, or not allowed. Then this browser is a new one the next time.
  }
  emit()
  v.onOlder = emit
  void v.lookBack(seen.get()).then(() => (emit(), seen.save(v)))
}
function forget(): void {
  vault = null
  toasts = []
  openDialogs.clear()
  for (const d of document.querySelectorAll('dialog')) d.close()
  emit()
}
/** Why the page asks for the password again, when nobody asked for it to lock. */
export let whyLocked = ''
const SIGNED_OUT = 'This page was signed out. Its sign-in ended, or was ended on another device.'
export function lock(why = ''): void {
  const v = vault
  const typed = [...openDialogs].some((x) => x.state() === 'typed')
  forget()
  whyLocked = [why, why && typed && 'What you were typing was not saved.'].filter(Boolean).join(' ')
  emit()
  if (v) void v.api.json('POST', '/logout').catch(() => {})
}

// Leaving the page ends its sign-in too. The browser may keep the page for the Back button, so it forgets its keys as well.
addEventListener('pagehide', () => {
  if (!vault) return
  // Nobody waits for the answer any more, and it is sent all the same.
  void fetch(`${vault.api.base}/api/logout`, { method: 'POST', keepalive: true, headers: { Authorization: `Bearer ${vault.api.auth}` } }).catch(() => {})
  forget()
})

// ---- toasts
export interface Toast {
  id: number
  text: string
  error?: boolean
  undo?: () => void
}
let toasts: Toast[] = []
let nextToast = 1
export const useToasts = (): Toast[] => {
  useVersion()
  return toasts
}
/** With `undo` it has a button for that, and time to get there. Returns what takes it away earlier. */
export function toast(text: string, error = false, undo?: () => void): () => void {
  const id = nextToast++
  toasts = [...toasts.slice(-2), { id, text, error, undo }]
  emit()
  const away = () => {
    if (!toasts.some((t) => t.id === id)) return
    toasts = toasts.filter((t) => t.id !== id)
    emit()
  }
  setTimeout(away, undo ? 10000 : error ? 7000 : 2600)
  return away
}

export const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Runs a change, refreshes the view and reports the outcome. Returns whether it worked. */
export async function act(fn: (v: Vault) => Promise<unknown>, done?: string): Promise<boolean> {
  try {
    const v = getVault()
    // The last change may have arrived after all. Without looking, a second try would add everything twice.
    if (v.unsure) await v.sync()
    await fn(v)
    emit()
    void seen.save(vault)
    if (done) toast(done)
    return true
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return lock(SIGNED_OUT), false
    if (e instanceof ApiError && e.status === 409) await vault?.sync().catch(() => {})
    emit()
    toast(message(e), true)
    return false
  }
}

let lastSave: Promise<unknown> = Promise.resolve()
/** One after the other. Of two at the same time, both would start from the same copy, and the second would be refused. */
export function saveSettings(fields: Partial<Settings>, done?: string): Promise<boolean> {
  const mine = lastSave.then(() => act((v) => v.commit([{ id: SETTINGS_ID, put: { ...v.data.settings, ...fields } }]), done))
  lastSave = mine
  return mine
}

// ---- picking up changes made by AI tools, and locking when idle
let lastActive = Date.now()
/** Long work counts as being there, so that the page does not lock halfway. */
export const stillHere = (): void => void (lastActive = Date.now())
for (const e of ['pointerdown', 'keydown', 'wheel'] as const) addEventListener(e, () => (lastActive = Date.now()), { passive: true })

export const lockMinutes = {
  get: (): number => Number(localStorage.getItem('lock-minutes') ?? 15),
  set: (n: number) => localStorage.setItem('lock-minutes', String(n)),
}
let asked = 0
setInterval(() => {
  if (!vault) return
  const minutes = lockMinutes.get()
  if (minutes && Date.now() - lastActive > minutes * 60000) return lock(`Locked, because this page was not used for ${plural(minutes, 'minute')}.`)
  if (document.visibilityState !== 'visible') return
  // A shared server answers many people, so a page nobody is using asks it less often.
  if (BASE && Date.now() - lastActive > 60000 && Date.now() - asked < 19000) return
  asked = Date.now()
  vault.sync().then(
    (changed) => changed && (emit(), void seen.save(vault)),
    (e: unknown) => e instanceof ApiError && e.status === 401 && lock(SIGNED_OUT),
  )
}, 4000)

// ---- theme
export type Theme = 'system' | 'light' | 'dark'
const media = matchMedia('(prefers-color-scheme: dark)')
export const theme = {
  get: (): Theme => (localStorage.getItem('theme') as Theme | null) ?? 'system',
  set(t: Theme) {
    localStorage.setItem('theme', t)
    theme.apply()
    emit()
  },
  apply() {
    const t = theme.get()
    document.documentElement.dataset.theme = t === 'system' ? (media.matches ? 'dark' : 'light') : t
  },
}
media.addEventListener('change', theme.apply)

/** The program this computer opens folders with. */
export const editor = {
  get: (): Editor | null => {
    const x = localStorage.getItem('editor')
    return x && Object.hasOwn(EDITORS, x) ? (x as Editor) : null
  },
  set: (x: Editor) => (localStorage.setItem('editor', x), emit()),
}

/** The apps that were opened last. Only this page knows them, and nothing about it stays in the browser. */
let last: string[] = []
export const opened = {
  get: (): string[] => last,
  add(id: string) {
    if (last[0] === id) return
    last = [id, ...last.filter((x) => x !== id)].slice(0, 12)
    emit()
  },
}

/** Somebody does not want to see the first steps any more. */
const STEPS = () => `steps:${HERE}`
export const stepsHidden = {
  get: (): boolean => localStorage.getItem(STEPS()) !== null,
  set: () => localStorage.setItem(STEPS(), 'hidden'),
}

// ---- a program on this computer that wants to be let in

const ASKING = 'computer'
/** It stays while somebody signs in or makes an account, which can load the page again. Only in this tab, and not for long. */
function takeAsking(): boolean {
  const asking = readAsking(location.hash)
  if (!asking) return false
  sessionStorage.setItem(ASKING, JSON.stringify({ asking, until: Date.now() + 10 * 60000 }))
  history.replaceState(null, '', `${location.pathname}#/`)
  return true
}
export const computer = {
  get(): Asking | null {
    try {
      const x = JSON.parse(sessionStorage.getItem(ASKING) ?? 'null') as { asking: Asking; until: number } | null
      return x && x.until > Date.now() ? x.asking : null
    } catch {
      return null
    }
  },
  forget: () => sessionStorage.removeItem(ASKING),
}
takeAsking()

// ---- hash router
const readRoute = () => {
  const path = location.hash.replace(/^#\/?/, '')
  try {
    return decodeURI(path).split('/').filter(Boolean)
  } catch {
    // A link that was cut off in the middle of a letter.
    return []
  }
}
/** Forms and questions on top of the page. Before the page behind one changes, it gets to ask about what was typed in it. */
export interface Open {
  state: () => 'free' | 'typed' | 'stays'
  /** Asks whether to throw away what was typed, and if so does what comes next. */
  ask: (then: () => void) => void
  close: () => void
}
export const openDialogs = new Set<Open>()
addEventListener('beforeunload', (e) => {
  if ([...openDialogs].some((x) => x.state() !== 'free')) e.preventDefault()
})

let route = readRoute()
let address = location.hash
addEventListener('hashchange', () => {
  if (takeAsking()) return void ((address = location.hash), (route = []), emit())
  const holds = [...openDialogs].find((x) => x.state() !== 'free')
  if (holds) {
    const to = location.hash
    history.pushState(null, '', address || '#/')
    if (holds.state() === 'typed') holds.ask(() => (location.hash = to))
    return
  }
  for (const x of openDialogs) x.close()
  address = location.hash
  route = readRoute()
  emit()
  document.querySelector('main')?.scrollTo(0, 0)
})
export function useRoute(): string[] {
  useVersion()
  return route
}
export const go = (path: string): void => void (location.hash = `/${path}`)
