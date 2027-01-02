import { FRAMEWORKS } from './frameworks.ts'
import type { Scan } from './import.ts'
import { liveRows } from './live.ts'
import type { App, Data, Hint, Rec } from './model.ts'
import { PROVIDERS } from './providers.ts'
import type { Vault } from './vault.ts'

/** Apps that belong together, such as a website and its backend in another repository. */

const isApp = (x: Rec<App> | undefined): x is Rec<App> => !!x
/** The apps that the user linked with this one. A link counts from both sides, whichever app it is saved with. */
export function relatedTo(d: Data, app: Rec<App>): Rec<App>[] {
  const ids = new Set([...(app.related ?? []), ...d.apps.filter((a) => a.related?.includes(app.id)).map((a) => a.id)])
  ids.delete(app.id)
  return d.apps.filter((a) => ids.has(a.id))
}
/** The same apps in the same order, but those that belong together follow each other. */
export function together(d: Data, apps: Rec<App>[]): Rec<App>[] {
  const out = new Set<Rec<App>>()
  const add = (a: Rec<App>) => {
    if (out.has(a)) return
    out.add(a)
    for (const b of relatedTo(d, a)) if (apps.includes(b)) add(b)
  }
  for (const a of apps) add(a)
  return [...out]
}
/** Links this app with exactly these. */
export async function setRelated(vault: Vault, id: string, ids: string[]): Promise<void> {
  const want = [...new Set(ids)].filter((x) => x !== id)
  const d = vault.data
  const app = d.apps.find((a) => a.id === id)!
  const changes = d.apps.flatMap((a) => (a.id !== id && a.related?.includes(id) && !want.includes(a.id) ? [{ id: a.id, put: { ...a, related: a.related.filter((x) => x !== id) } }] : []))
  const mark = (x: string) => `related:${x}`
  await vault.commit([...changes, { id, put: { ...app, related: want, hints: app.hints?.filter((h) => !want.includes(h.appId)), notNeeded: app.notNeeded?.filter((m) => !want.some((x) => m === mark(x))) } }])
}
/** The user said that these two have nothing to do with each other. A later scan does not ask again. */
export const setUnrelated = (vault: Vault, id: string, other: string): Promise<unknown> => {
  const app = vault.data.apps.find((a) => a.id === id)!
  return vault.patch<App>(id, { notNeeded: [...new Set([...(app.notNeeded ?? []), `related:${other}`])] })
}
const refused = (a: App & { id: string }, b: App & { id: string }) => !!a.notNeeded?.includes(`related:${b.id}`) || !!b.notNeeded?.includes(`related:${a.id}`)

export interface Guess { app: Rec<App>; other: Rec<App>; hint: Hint }
/** Pairs that a scan found and nobody decided about yet, each once. */
export function guesses(d: Data, only?: Rec<App>): Guess[] {
  const out: Guess[] = []
  for (const app of d.apps) for (const hint of app.hints ?? []) {
    const other = d.apps.find((a) => a.id === hint.appId)
    if (!isApp(other) || other === app || app.status === 'archived' || other.status === 'archived' || refused(app, other) || relatedTo(d, app).includes(other)) continue
    if (only && only.id !== app.id && only.id !== other.id) continue
    if (!out.some((g) => g.app === other && g.other === app)) out.push({ app, other, hint })
  }
  return out
}
export const sayGuess = ({ app, other, hint }: Guess): string =>
  hint.how === 'address' ? `${hint.from} of ${app.name} has the address of ${other.name}.` : hint.how === 'name' ? 'They have the same name, but for the ending.' : `${hint.from} of ${app.name} mentions ${other.name}.`

// ------------------------------------------------------------------ finding them

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** Names that many things have, so that reading them somewhere says nothing. */
const COMMON = new Set([
  ...'admin android application backend billing board client cloud common config console dashboard database desktop email example frontend front gateway internal landing landingpage library login mobile monitor monorepo notes packages platform playground plugin portal portfolio project projects sandbox scripts search server service services shared sidebar starter status store studio support template testing tools tracker website worker workspace'.split(' '),
  ...FRAMEWORKS.map((f) => plain(f.name)), ...PROVIDERS.map((p) => plain(p.name)),
])
const ENDING = /(api|backend|frontend|server|client|web|app|mobile|ios|android|desktop|admin|site|website|landing|docs|worker|bot|ui|dashboard)$/
/** Also a name that is made of nothing else, such as "Web app". */
const common = (name: string): boolean => COMMON.has(plain(name)) || name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((w) => COMMON.has(w.toLowerCase()) || w.toLowerCase().replace(ENDING, '') === '')
const last = (path: string) => path.replace(/\.git$/, '').split(/[\\/]/).filter(Boolean).at(-1) ?? ''
const namesOf = (a: App): string[] => [a.name, a.slug, ...(a.repos ?? []).map((r) => last(r.url)), ...(a.copies ?? []).map((c) => last(c.path))].filter(Boolean)
/** "PentestKit" is also written "Pentest Kit" and "pentest-kit". */
const written = (name: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean).join('[\\s_.-]?')}(?![\\p{L}\\p{N}])`, 'giu')
const base = (name: string): string => {
  const p = plain(name)
  return p.replace(ENDING, '').replace(ENDING, '') || p
}
const hostIn = (x: string | undefined): string | undefined => /^(?:[a-z]+:\/\/)?(?:[^/@\s]*@)?([a-z0-9.-]+\.[a-z]{2,})(?:[:/?#]|$)/i.exec(x ?? '')?.[1]?.toLowerCase().replace(/^www\./, '')

/** Every address at which somebody reaches this app. */
function hostsOf(d: Data, app: Rec<App>): Set<string> {
  const live = liveRows(d).filter((r) => r.app?.id === app.id).flatMap((r) => [r.url, ...(r.domains ?? [])])
  return new Set([...d.environments.filter((e) => e.appId === app.id).map((e) => e.url), ...d.domains.filter((x) => x.appIds.includes(app.id)).map((x) => x.name), ...live].flatMap((x) => hostIn(x) ?? []))
}

/** What the files of one app say about the other. An address says most, and a name that is only mentioned the least. */
export function hintAt(d: Data, app: Rec<App>, other: Rec<App>, scan: Pick<Scan, 'envs' | 'said'>): Hint | undefined {
  const own = hostsOf(d, app)
  const hosts = new Set([...hostsOf(d, other)].filter((h) => !own.has(h)))
  for (const e of scan.envs) for (const p of e.pairs) {
    const h = hosts.size ? hostIn(p.value) : undefined
    if (h && hosts.has(h)) return { appId: other.id, how: 'address', from: p.key }
  }
  const [mine, theirs] = [namesOf(app), namesOf(other)]
  const same = mine.map(base).find((b) => b.length > 3 && !COMMON.has(b) && theirs.some((t) => base(t) === b))
  if (same && plain(app.name) !== plain(other.name)) return { appId: other.id, how: 'name', from: same }
  // A name that is a part of this app's own name is most likely this app.
  const names = theirs.filter((t, i) => {
    const p = plain(t)
    return p.length > 4 && !common(t) && !mine.some((m) => plain(m).includes(p)) && theirs.findIndex((x) => plain(x) === p) === i
  }).map(written)
  let count = 0
  let from = ''
  for (const { file, text } of scan.said) {
    const n = Math.max(0, ...names.map((re) => text.match(re)?.length ?? 0))
    if (n && !from) from = file
    count += n
  }
  return count > 1 ? { appId: other.id, how: 'said', from } : undefined
}

/** After a scan: notes which of the other apps each one seems to belong with. Only asks, and links nothing by itself. */
export async function relate(vault: Vault, scans: Map<string, Scan>): Promise<Guess[]> {
  const d = vault.data
  const changed: { id: string; put: App }[] = []
  for (const [id, scan] of scans) {
    const app = d.apps.find((a) => a.id === id)
    if (!app) continue
    const linked = relatedTo(d, app)
    const hints = d.apps.filter((o) => o !== app && o.status !== 'archived' && !linked.includes(o) && !refused(app, o)).flatMap((o) => hintAt(d, app, o, scan) ?? []).slice(0, 8)
    if (JSON.stringify(hints) !== JSON.stringify(app.hints ?? [])) changed.push({ id, put: { ...app, hints } })
  }
  if (changed.length) await vault.commit(changed)
  return guesses(vault.data).filter((g) => scans.has(g.app.id))
}
