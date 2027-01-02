import { CONNECTOR_NAME } from './connectors.ts'
import { liveRows } from './live.ts'
import { sayTypes, typesOf } from './apptypes.ts'
import { ENV_TYPES, type App, type AppType, type Data, type Environment, type Rec, type Secret } from './model.ts'
import { PROVIDER, type Provider, providerForKey, PROVIDERS, sayTag } from './providers.ts'
import { placeName, toolList } from './tools.ts'

/** Answers "where is it?". The web app, the command line and the AI tools all ask here, so they all give the same answer. */

export type FoundKind = 'app' | 'service' | 'env' | 'key' | 'file' | 'domain' | 'repo' | 'account' | 'task' | 'tool'
export const FOUND: Record<FoundKind, string> = { app: 'App', service: 'Service', env: '.env file', key: 'Key', file: 'File', domain: 'Domain', repo: 'Code', account: 'Connected account', task: 'Task', tool: 'AI tool' }

export interface Found {
  kind: FoundKind
  /** Of the record behind it. A key is one line for all environments of an app, and has the id of the first. One that only a host has goes by its app. */
  id: string
  title: string
  /** In one line: where it is kept, and what it belongs to. */
  where: string
  apps: Rec<App>[]
  provider?: string
  url?: string
  /** Where it is on the computer the project is on. */
  path?: string
  environments?: string[]
  /** Everything else it can be found by, in lower case. */
  more: string
}

const list = (...x: (string | false | undefined)[]): string => x.filter(Boolean).join(', ')
const join = (folder: string | undefined, file: string) => (folder ? `${folder.replace(/\/+$/, '')}/${file}` : undefined)
/** Local, staging, production: the same order everywhere. */
export const byType = (a: Environment, b: Environment): number => ENV_TYPES.indexOf(a.type) - ENV_TYPES.indexOf(b.type) || a.name.localeCompare(b.name)

/** What people also call a type. */
const ALSO: Partial<Record<AppType, string>> = { web: 'web app', android: 'phone mobile', ios: 'apple phone mobile', desktop: 'desktop mac windows', server: 'server api' }
const typeWords = (a: App) => [sayTypes(a), ...typesOf(a).map((t) => ALSO[t])].join(' ')

/** Everything in a vault that someone may be looking for. Names and places only, never a value. */
export function findable(d: Data): Found[] {
  const app = new Map(d.apps.map((a) => [a.id, a]))
  const env = new Map(d.environments.map((e) => [e.id, e]))
  const service = new Map(d.services.map((s) => [s.id, s]))
  const appsOf = (ids: string[]) => ids.flatMap((id) => app.get(id) ?? [])
  const names = (apps: Rec<App>[]) => apps.map((a) => a.name).join(', ')
  const out: Found[] = []
  const add = (f: Omit<Found, 'more'>, ...more: (string | undefined)[]) => void out.push({ ...f, more: [f.where, f.url, f.path, ...f.apps.map((a) => a.name), ...more].filter(Boolean).join(' ').toLowerCase() })

  for (const a of d.apps) {
    const url = d.environments.find((e) => e.appId === a.id && e.type === 'production' && e.url)?.url
    add({ kind: 'app', id: a.id, title: a.name, where: list(a.description, url?.replace(/^https?:\/\//, ''), a.localPath) || 'App', apps: [a], url, path: a.localPath }, 'app project', a.slug, a.stack?.join(' '), typeWords(a), a.labels?.join(' '), a.notes, a.setup, a.status)
    for (const r of a.repos ?? []) add({ kind: 'repo', id: a.id, title: r.url.replace(/^https?:\/\/(www\.)?/, ''), where: list(r.label, `Code of ${a.name}`), apps: [a], url: r.url }, 'code repo repository git')
  }
  for (const a of d.apps)
    for (const t of a.needs?.tags ?? []) {
      const s = d.services.find((x) => x.provider === t.provider && x.appIds.includes(a.id))
      if (t.id) add({ kind: s ? 'service' : 'app', id: s?.id ?? a.id, title: t.id, where: `${sayTag({ ...t, id: undefined })} of ${a.name}`, apps: [a], provider: t.provider, path: join(a.localPath, t.from) }, 'tracking id tag script analytics')
    }
  for (const t of toolList(d)) {
    const first = t.places[0]!
    add({
      kind: 'tool', id: t.id, title: `${t.name} ${t.kind === 'server' ? 'MCP server' : t.kind}`, where: `${first.app ? 'In' : 'On'} ${t.places.map(placeName).join(', ')}: ${first.files[0] ?? ''}`,
      apps: t.places.flatMap((p) => p.app ?? []), provider: t.provider, path: first.app ? join(first.app.localPath, first.files[0] ?? '') : first.files[0],
    }, 'ai tool mcp server skill agent command prompt', t.runs)
  }
  for (const s of d.services) {
    const apps = appsOf(s.appIds)
    add({ kind: 'service', id: s.id, title: s.name, where: list(s.account && `Login ${s.account}`, apps.length ? `used by ${names(apps)}` : 'not used by any app').replace(/^./, (c) => c.toUpperCase()), apps, provider: s.provider, url: s.dashboardUrl }, 'service login account tool', PROVIDER.get(s.provider)?.name, s.category, s.purpose, s.plan, s.notes, s.setup)
  }
  for (const e of d.environments) {
    const a = app.get(e.appId)
    const count = d.secrets.reduce((n, s) => n + (s.environmentId === e.id ? 1 : 0), 0)
    if (!a || !count) continue
    const path = join(a.localPath, e.envFile ?? '.env')
    add({ kind: 'env', id: e.id, title: `${e.envFile ?? '.env'} of ${a.name}`, where: list(e.name, `${count} ${count === 1 ? 'variable' : 'variables'}`, path), apps: [a], path, environments: [e.name] }, '.env env environment variables', e.url, e.notes)
  }
  const keys = new Map<string, { a: Rec<App>; all: { s: Rec<Secret>; e: Rec<Environment> }[] }>()
  for (const s of d.secrets) {
    const a = app.get(s.appId)
    const e = env.get(s.environmentId)
    if (!a || !e) continue
    const id = `${a.id}/${s.key}`
    if (!keys.has(id)) keys.set(id, { a, all: [] })
    keys.get(id)!.all.push({ s, e })
  }
  for (const { a, all } of keys.values()) {
    all.sort((x, y) => byType(x.e, y.e))
    const s = all[0]!.s
    const from = all.map((x) => x.s.serviceId && service.get(x.s.serviceId)).find(Boolean)
    add({ kind: 'key', id: s.id, title: s.key, where: `In ${a.name}: ${all.map((x) => x.e.name).join(', ')}`, apps: [a], provider: (from && from.provider) || undefined, path: join(a.localPath, all[0]!.e.envFile ?? '.env'), environments: all.map((x) => x.e.name) }, 'key variable secret', from ? from.name : '', from ? PROVIDER.get(from.provider)?.name : '', ...all.map((x) => x.s.note))
  }
  // A key that only a host has is the hardest to find again.
  const away = new Map<string, { a: Rec<App>; name: string; at: Set<string> }>()
  for (const r of liveRows(d)) {
    const a = r.app
    if (!a) continue
    for (const [at, names] of [[CONNECTOR_NAME[r.provider], r.keys?.map((k) => k.name)], ['GitHub Actions', r.secrets]] as const)
      for (const name of names ?? []) {
        const id = `${a.id}/${name}`
        if (keys.has(id)) continue
        if (!away.has(id)) away.set(id, { a, name, at: new Set() })
        away.get(id)!.at.add(`${at} (${r.name})`)
      }
  }
  for (const { a, name, at } of away.values()) {
    const p = providerForKey(name)
    add({ kind: 'key', id: a.id, title: name, where: `Only on ${[...at].join(' and ')}, for ${a.name}. Not saved here`, apps: [a], provider: p?.id }, 'key variable secret', p?.name)
  }
  for (const f of d.files) {
    const a = app.get(f.appId)
    if (a) add({ kind: 'file', id: f.id, title: f.name, where: list(f.purpose, `in ${a.name}`, f.path).replace(/^./, (c) => c.toUpperCase()), apps: [a], path: f.path && join(a.localPath, f.path) }, 'file signing key', f.notes)
  }
  for (const x of d.domains) add({ kind: 'domain', id: x.id, title: x.name, where: list(x.registrar && `Bought at ${x.registrar}`, x.dnsProvider && `DNS at ${x.dnsProvider}`, names(appsOf(x.appIds))) || 'Domain', apps: appsOf(x.appIds), url: `https://${x.name}` }, 'domain address dns', x.account, x.notes)
  for (const c of d.connections) add({ kind: 'account', id: c.id, title: c.name, where: list(`Connected to ${CONNECTOR_NAME[c.provider]}`, c.scope), apps: [], provider: c.provider }, 'connected account token', c.provider)
  for (const t of d.tasks) if (!t.done && app.get(t.appId)) add({ kind: 'task', id: t.id, title: t.title, where: list(`To do in ${app.get(t.appId)!.name}`, t.due && `due ${t.due}`), apps: [app.get(t.appId)!] }, 'task todo', t.notes)
  return out
}

/** Words of a question that say nothing about what is looked for. */
const FILLER = new Set('a an the my our is are was do does did i we you me which what where when who how of for in on at to from with and or used use uses using have has had find show see get please pls all any this that it its app apps project projects'.split(' '))
export function wordsOf(question: string): string[] {
  const words = question.toLowerCase().split(/[\s?!,;"'()]+/).filter(Boolean)
  const kept = words.filter((w) => !FILLER.has(w))
  return kept.length ? kept : words
}

/** How many letters to add, drop, change or swap to get from one word to the other, or 9 when it is more than `max`. */
export function typos(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return 9
  let before: number[] = []
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1]
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (same ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j]!, before[j - 2]! + 1)
    }
    if (Math.min(...next) > max) return 9
    before = row
    row = next
  }
  return row[b.length]!
}

const ACCENT = /[\u0300-\u036f]/g
/** Lower case and without accents, with every letter still in its place. */
const fold = (s: string): string => (/^[\x00-\x7f]*$/.test(s) ? s.toLowerCase() : Array.from(s, (c) => c.normalize('NFD').replace(ACCENT, '').toLowerCase().padEnd(c.length, ' ').slice(0, c.length)).join(''))
const squeeze = (s: string) => s.replace(/[^a-z0-9\u00c0-\uffff]+/g, '')
const parts = (s: string) => s.split(/[^a-z0-9\u00c0-\uffff]+/).filter((w) => w.length > 2)
/** What people say instead. */
const SAME: Record<string, string> = { db: 'database', pw: 'key', pass: 'key', password: 'key', passwords: 'key', token: 'key', tokens: 'key', secret: 'key', credential: 'key', credentials: 'key', creds: 'key', email: 'mail', website: 'web', hosting: 'host', repos: 'repo', github: 'git' }
/** Words that only name a kind of thing. Alone they are a question, next to others they decide nothing. */
const KINDS = new Set('key keys variable variables secret secrets token tokens password passwords credential credentials creds api service services login logins account accounts file files domain domains task tasks tool tools env .env code repo repos server production prod staging local'.split(' '))

interface Known { title: string; flat: string; more: string; titles: string[]; words: string[] }
const known = new WeakMap<Found, Known>()
const know = (f: Found): Known => {
  let k = known.get(f)
  if (!k) {
    const title = fold(f.title)
    const more = fold(f.more)
    known.set(f, (k = { title, flat: squeeze(title), more, titles: parts(title), words: [...new Set(parts(more))] }))
  }
  return k
}
/** 0 when the word is not there, otherwise higher the better it fits. */
function fit(word: string, k: Known): number {
  const at = k.title.indexOf(word)
  if (at !== -1) return k.title === word ? 12 : at === 0 ? 9 : /[a-z0-9]/.test(k.title[at - 1]!) ? 5 : 8
  // "keys" finds a key, and "logins" a login.
  const one = word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word
  if (k.more.includes(word) || k.more.includes(one) || k.title.includes(one)) return 3
  // "invoicefox" is Invoice Fox, and "stripe-secret" is STRIPE_SECRET_KEY.
  const flat = squeeze(word)
  if (flat.length > 3 && k.flat.includes(flat)) return 6
  return SAME[word] && (k.title.includes(SAME[word]) || k.more.includes(SAME[word])) ? 2 : 0
}
function almost(word: string, k: Known): number {
  if (word.length < 4) return 0
  const max = word.length < 7 ? 1 : 2
  const near = (list: string[]) => list.some((p) => typos(word, p, max) <= max || (p.length > word.length && typos(word, p.slice(0, word.length), 1) <= 1))
  return near(k.titles) ? 4 : near(k.words) ? 1 : 0
}

const WEIGHT: Record<FoundKind, number> = { app: 7, service: 6, env: 5, domain: 4, key: 3, file: 3, repo: 2, account: 2, task: 1, tool: 2 }

/**
 * The best answers first. What fits exactly goes before what fits with a small typing mistake, and when nothing has all
 * of the words, what has the most of them is better than no answer.
 */
export function find(all: Found[], question: string, max = 50): Found[] {
  const words = wordsOf(question).map(fold)
  if (!words.length) return all.slice(0, max)
  const sorted = (list: { f: Found; score: number }[]) => list.sort((a, b) => b.score - a.score || a.f.title.localeCompare(b.f.title)).slice(0, max).map((x) => x.f)
  const scored = (f: Found, list: number[]) => ({ f, score: list.reduce((n, x) => n + x, 0) * 10 + WEIGHT[f.kind] })
  const rows = all.map((f) => ({ f, k: know(f), fits: words.map((w) => fit(w, know(f))) }))
  const exact = rows.filter((r) => r.fits.every(Boolean))
  if (exact.length) return sorted(exact.map((r) => scored(r.f, r.fits)))
  for (const r of rows) r.fits = r.fits.map((n, i) => n || almost(words[i]!, r.k))
  const near = rows.filter((r) => r.fits.every(Boolean))
  if (near.length) return sorted(near.map((r) => scored(r.f, r.fits)))
  const names = words.map((w) => !KINDS.has(w))
  const has = rows.map((r) => r.fits.filter((n, i) => n && names[i]).length)
  const most = Math.max(0, ...has)
  return most ? sorted(rows.filter((_, i) => has[i] === most).map((r) => scored(r.f, r.fits))) : []
}

const appLists = new WeakMap<Data, Found[]>()
/** Apps by anything that belongs to them, also by the services and addresses they use. Without a question all of them, as they are. */
export function findApps(d: Data, question: string): Rec<App>[] {
  if (!question.trim()) return d.apps
  let list = appLists.get(d)
  if (!list) {
    const more = new Map<string, string[]>()
    const add = (ids: string[], ...words: (string | undefined)[]) => ids.forEach((id) => more.set(id, [...(more.get(id) ?? []), ...words.flatMap((w) => w ?? [])]))
    for (const s of d.services) add(s.appIds, s.name, s.account, PROVIDER.get(s.provider)?.name)
    for (const x of d.domains) add(x.appIds, x.name)
    for (const e of d.environments) add([e.appId], e.url, e.name)
    for (const a of d.apps) add([a.id], ...(a.repos ?? []).map((r) => r.url))
    appLists.set(d, (list = findable(d).filter((f) => f.kind === 'app' && f.title === f.apps[0]!.name).map((f) => ({ ...f, more: `${f.more} ${(more.get(f.id) ?? []).join(' ').toLowerCase()}` }))))
  }
  return find(list, question, Infinity).map((f) => f.apps[0]!)
}

/** The text in pieces, where `hit` marks what was typed. Words that say nothing are not marked, and a mistake is not either. */
export function marks(text: string, question: string): { text: string; hit: boolean }[] {
  const low = fold(text)
  const on = new Uint8Array(text.length)
  if (question.trim()) for (const w of wordsOf(question).map(fold)) if (w.length > 1 || text.length === 1) for (let at = low.indexOf(w); at !== -1; at = low.indexOf(w, at + w.length)) on.fill(1, at, at + w.length)
  const out: { text: string; hit: boolean }[] = []
  for (let i = 0; i < text.length; i++) {
    const hit = on[i] === 1
    const last = out.at(-1)
    if (last?.hit === hit) last.text += text[i]
    else out.push({ text: text[i]!, hit })
  }
  return out
}

/** Services that exist but are not in the vault, for someone who searches for one they have not saved. */
export function findNew(question: string, d: Data): Provider[] {
  const said = wordsOf(question)
  const q = (said.length > 1 ? said.filter((w) => !KINDS.has(w)) : said).join(' ')
  if (q.length < 3) return []
  const has = new Set(d.services.map((s) => s.provider))
  const fits = (how: (name: string) => boolean) => PROVIDERS.filter((p) => !has.has(p.id) && how(p.name.toLowerCase())).slice(0, 3)
  const exact = fits((n) => n.startsWith(q) || n.split(/[^a-z0-9]+/).some((w) => w.startsWith(q)))
  return exact.length ? exact : q.length > 3 ? fits((n) => typos(q, n, 1) <= 1) : []
}
