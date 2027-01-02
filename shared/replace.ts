import { byType } from './find.ts'
import { actionsPage, liveRows, settingsPage } from './live.ts'
import { variablesOf } from './lookup.ts'
import type { App, Data, Environment, LinkProvider, Rec, Secret } from './model.ts'
import { keyPage, otherHost, PROVIDER, providerForKey, type Provider } from './providers.ts'
import type { Vault } from './vault.ts'

/** Replacing a key: where it is used, a new value everywhere at once, and what is left to do in other places. Names only, apart from the new value. */

export interface KeyPlace { secret: Rec<Secret>; app: Rec<App>; env: Rec<Environment> }

/** Every place that has exactly the value of this one, which comes first. Short values are not compared. */
export function placesOf(d: Data, id: string): KeyPlace[] {
  const app = new Map(d.apps.map((a) => [a.id, a]))
  const env = new Map(d.environments.map((e) => [e.id, e]))
  const first = d.secrets.find((s) => s.id === id)
  if (!first) return []
  return d.secrets.filter((s) => s === first || (first.fp && s.fp === first.fp)).flatMap((secret) => {
    const a = app.get(secret.appId)
    const e = env.get(secret.environmentId)
    return a && e ? [{ secret, app: a, env: e }] : []
  }).sort((x, y) => Number(y.secret === first) - Number(x.secret === first) || Number(y.app.id === first.appId) - Number(x.app.id === first.appId) || x.app.name.localeCompare(y.app.name) || byType(x.env, y.env))
}

/** The different values that one app has under one name, such as a test key and a live key. Each with the environments that have it. */
export function valuesOf(d: Data, s: Rec<Secret>): { id: string; envs: Rec<Environment>[] }[] {
  const by = new Map<string, { id: string; envs: Rec<Environment>[] }>()
  for (const x of variablesOf(d, s.appId)) {
    const env = x.key === s.key && d.environments.find((e) => e.id === x.environmentId)
    if (!env) continue
    const same = by.get(x.fp ?? x.id)
    if (same) same.envs.push(env)
    else by.set(x.fp ?? x.id, { id: x.id, envs: [env] })
  }
  return [...by.values()].map((v) => ({ ...v, envs: v.envs.sort(byType) })).sort((a, b) => byType(a.envs[0]!, b.envs[0]!))
}

/** Who issues this key. */
export function issuerOf(d: Data, s: Secret): { provider?: Provider; name?: string; url?: string; /** Where the link leads, when that is not the service. */ at?: string } {
  const service = d.services.find((x) => x.id === s.serviceId)
  const provider = (service && PROVIDER.get(service.provider)) ?? providerForKey(s.key)
  const page = keyPage(provider)
  return { provider, name: service?.name ?? provider?.name, url: page ?? service?.dashboardUrl, at: page ? undefined : otherHost(service?.dashboardUrl, provider?.id) }
}

/** One word of a command. Names come from records that other tools can write, so nothing in them may run. */
const word = (s: string) => (/^[\w./~-]+$/.test(s) && !s.startsWith('-') ? s : `'${s.replace(/\p{Cc}/gu, '').replaceAll("'", "'\\''")}'`)

/** A place outside the vault that still has the old value. */
export type Elsewhere =
  | { kind: 'host'; provider: LinkProvider; name: string; app: Rec<App>; keys: string[]; url?: string }
  | { kind: 'actions'; name: string; app: Rec<App>; keys: string[]; url?: string }
  | { kind: 'server'; provider: string; name: string; app: Rec<App>; env: Rec<Environment>; keys: string[]; url?: string }
  | { kind: 'file'; app: Rec<App>; env: Rec<Environment>; path: string; computer?: string; command: string }

export function elsewhere(d: Data, places: KeyPlace[]): Elsewhere[] {
  const out: Elsewhere[] = []
  const names = (list: KeyPlace[]) => [...new Set(list.map((p) => p.secret.key))]
  const told = new Set<string>()
  for (const row of liveRows(d)) {
    const uses = (names?: string[]) => places.filter((p) => p.app.id === row.app?.id && names?.some((k) => k.toUpperCase() === p.secret.key.toUpperCase()))
    const builds = uses(row.secrets)
    if (builds.length) out.push({ kind: 'actions', name: row.name, app: row.app!, keys: names(builds), url: actionsPage(row) })
    const mine = places.filter((p) => p.app.id === row.app?.id && row.keys?.some((k) => k.name === p.secret.key))
    if (!mine.length) continue
    told.add(`${row.app!.id}/${row.connection.serviceId}`)
    out.push({ kind: 'host', provider: row.provider, name: row.name, app: row.app!, keys: names(mine), url: settingsPage(row) })
  }
  const seen = new Set<string>()
  for (const p of places) {
    if (seen.has(p.env.id)) continue
    seen.add(p.env.id)
    const host = p.env.hostId && !told.has(`${p.app.id}/${p.env.hostId}`) && d.services.find((s) => s.id === p.env.hostId)
    if (host) out.push({ kind: 'server', provider: host.provider, name: host.name, app: p.app, env: p.env, keys: names(places.filter((x) => x.env === p.env)), url: host.dashboardUrl })
    if (p.env.type !== 'local' && !p.env.envFile) continue
    const copies = p.app.copies?.length ? p.app.copies : p.app.localPath ? [{ path: p.app.localPath, computer: undefined }] : []
    for (const c of copies) {
      const path = `${c.path.replace(/\/+$/, '')}/${p.env.envFile ?? '.env'}`
      // The command finds the main folder by itself.
      const other = c.path !== p.app.localPath ? ` -o ${word(path)}` : ''
      out.push({ kind: 'file', app: p.app, env: p.env, path, computer: c.computer || undefined, command: `node ~/.vibehangar/cli.mjs env update ${word(p.app.slug)} ${word(p.env.name)}${other}` })
    }
  }
  return out
}

/** What the history of a repository shows is worth nothing once an app has another value for it everywhere. The next scan would say the same. */
async function pastIsOver(vault: Vault, replaced: Rec<Secret>[]): Promise<void> {
  const d = vault.data
  for (const app of d.apps) {
    const all = variablesOf(d, app.id).filter((s) => s.hasSecret)
    const gone = new Set(replaced.filter((r) => r.appId === app.id && all.every((s) => s.key !== r.key || replaced.some((x) => x.id === s.id))).map((r) => r.key))
    const leaks = app.needs?.leaks?.flatMap((x) => {
      const what = x.where === 'history' ? x.what.filter((k) => !gone.has(k)) : x.what
      return what.length ? [{ ...x, what }] : []
    })
    // The key is saved already, so this must not make it look as if it is not.
    if (leaks && JSON.stringify(leaks) !== JSON.stringify(app.needs!.leaks)) await vault.patch<App>(app.id, { needs: { ...app.needs!, leaks } }).catch(() => undefined)
  }
}

/** Changes with the value, and only then. */
export const version = (s: Secret): string => `${s.fp ?? ''}/${s.changedAt}`

/**
 * Saves the new value in all these places, or in none. The old one stays under earlier versions.
 * Returns other variables of the same apps that have the old value inside them, such as the address of a database.
 */
export async function replaceValue(vault: Vault, places: Rec<Secret>[], value: string, expiresOn?: string): Promise<KeyPlace[]> {
  if (!value) throw new Error('Paste the new value first.')
  const ids = places.map((s) => s.id)
  await vault.sync()
  const d = vault.data
  const mine = d.secrets.filter((s) => ids.includes(s.id))
  if (mine.length !== ids.length) throw new Error('One of these variables was removed in the meantime. Open this window again.')
  const moved = mine.find((s) => version(s) !== version(places.find((p) => p.id === s.id)!))
  if (moved) throw new Error(`${moved.key} got another value in the meantime. Open this window again.`)
  const near = [...new Set(mine.map((s) => s.appId))].flatMap((id) => variablesOf(d, id)).filter((s) => s.hasSecret)
  const values = await vault.readSecrets([...new Set([...near.map((s) => s.id), ...mine.filter((s) => s.hasSecret).map((s) => s.id)])])
  const old = new Set(mine.flatMap((s) => values.get(s.id) ?? []).filter((v) => v.length >= 8))
  if (mine.every((s) => values.get(s.id) === value)) throw new Error('This is the value that is saved already.')
  const now = Date.now()
  await vault.commit(mine.map((s) => {
    const { id, rev, updatedAt: _u, hasSecret: _h, ...put } = s
    return { id, rev, put: { ...put, changedAt: now, expiresOn }, secret: value }
  }))
  await pastIsOver(vault, mine)
  const inside = near.filter((s) => !ids.includes(s.id) && [...old].some((v) => values.get(s.id)!.includes(v)))
  return inside.flatMap((s) => placesOf(vault.data, s.id).slice(0, 1))
}
