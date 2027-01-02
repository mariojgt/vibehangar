import type { Revision } from './api.ts'
import { formatDotenv, holdsValue, wasCut, type EnvPair } from './dotenv.ts'
import { endOfValue } from './ends.ts'
import type { App, Data, Entity, Environment, Rec, Secret, Service } from './model.ts'
import { environmentsOf, variables } from './lookup.ts'
import { slugify } from './model.ts'
import { PROVIDER, providerForKey } from './providers.ts'
import type { Change, Vault } from './vault.ts'

/** Operations that touch several records at once, shared by every client. */

export function findApp(d: Data, ref: string): Rec<App> | undefined {
  const q = ref.trim().toLowerCase()
  return (
    d.apps.find((a) => a.id === ref || a.slug === q || a.name.toLowerCase() === q) ??
    d.apps.find((a) => a.localPath && a.localPath.replace(/\/+$/, '') === ref.replace(/\/+$/, '')) ??
    d.apps.find((a) => a.slug === slugify(ref, ''))
  )
}

export function findEnvironment(d: Data, appId: string, ref: string): Rec<Environment> | undefined {
  const envs = environmentsOf(d, appId)
  const q = ref.trim().toLowerCase()
  // A project with several programs has more than one production. Then only the name or the file says which.
  const ofType = envs.filter((e) => e.type === q)
  return envs.find((e) => e.id === ref || e.name.toLowerCase() === q) ?? envs.find((e) => e.envFile === ref) ?? (ofType.length === 1 ? ofType[0] : undefined)
}

export function uniqueSlug(d: Data, name: string, exceptId?: string): string {
  const base = slugify(name)
  const taken = new Set(d.apps.filter((a) => a.id !== exceptId).map((a) => a.slug))
  let slug = base
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`
  return slug
}

/** Uses the app's own service for a provider, else the only one in the vault, else makes one. */
export function linkProvider(d: Data, appId: string, providerId: string, pending: Map<string, string>, newId: () => string, changes: Change[]): string {
  const done = pending.get(providerId)
  if (done) return done
  const all = d.services.filter((s) => s.provider === providerId)
  const mine = all.find((s) => s.appIds.includes(appId))
  let id: string
  if (mine) id = mine.id
  else if (all.length === 1) {
    id = all[0]!.id
    changes.push({ id, put: { ...all[0]!, appIds: [...all[0]!.appIds, appId] } })
  } else {
    const p = PROVIDER.get(providerId)!
    id = newId()
    const s: Service = { kind: 'service', name: p.name, provider: p.id, category: p.category, appIds: [appId], dashboardUrl: p.dashboard }
    changes.push({ id, put: s })
  }
  pending.set(providerId, id)
  return id
}

export interface SetEnvResult {
  added: string[]
  changed: string[]
  unchanged: string[]
  removed: string[]
  /** Left as they are, because `keep` said so. */
  kept: string[]
}

/**
 * Saves variables into an environment, linking each one to the service its name points at.
 * `replace` also removes variables that are not in `pairs`. `keep` can protect a saved value from a different one.
 */
export async function setVariables(vault: Vault, env: Rec<Environment>, pairs: EnvPair[], opts: { replace?: boolean; keep?: (p: EnvPair, saved: Rec<Secret>) => boolean; newId: () => string }): Promise<SetEnvResult> {
  // What another device saved a moment ago counts too, or the same name would be there twice.
  await vault.sync()
  const d = vault.data
  if (!vault.get(env.id)) throw new Error(`${env.name} was deleted in the meantime.`)
  const existing = new Map(variables(d, env.id).map((s) => [s.key, s]))
  const known = pairs.filter((p) => existing.has(p.key)).map((p) => existing.get(p.key)!.id)
  const values = known.length ? await vault.readSecrets(known) : new Map<string, string>()
  // An empty one has no value to read.
  for (const id of known) if (!vault.get(id)?.hasSecret) values.set(id, '')
  const res: SetEnvResult = { added: [], changed: [], unchanged: [], removed: [], kept: [] }
  const changes: Change[] = []
  const pending = new Map<string, string>()
  let order = Math.max(0, ...[...existing.values()].map((s) => s.order)) + 1

  for (const p of pairs) {
    const cur = existing.get(p.key)
    // Saved before this was looked at.
    const end = cur && !cur.expiresOn && values.get(cur.id) === p.value ? endOfValue(p.value) : undefined
    if (cur && values.get(cur.id) === p.value && (p.note ? p.note === cur.note : !cur.note || !holdsValue(cur.note))) {
      res.unchanged.push(p.key)
      if (end) changes.push({ id: cur.id, put: { ...cur, expiresOn: end } })
      continue
    }
    if (cur?.hasSecret && values.get(cur.id) !== p.value && !wasCut(values.get(cur.id)!, p.value) && opts.keep?.(p, cur)) {
      res.kept.push(p.key)
      continue
    }
    const provider = providerForKey(p.key)
    const serviceId = cur?.serviceId ?? (provider ? linkProvider(d, env.appId, provider.id, pending, opts.newId, changes) : undefined)
    const valueChanged = !cur || values.get(cur.id) !== p.value
    changes.push({
      id: cur?.id,
      rev: cur?.rev,
      put: {
        ...cur, kind: 'secret', appId: env.appId, environmentId: env.id, key: p.key, serviceId, note: p.note ?? (cur?.note && !holdsValue(cur.note) ? cur.note : undefined),
        order: cur?.order ?? order++, fp: cur?.fp, changedAt: valueChanged ? Date.now() : cur.changedAt, expiresOn: valueChanged ? undefined : cur.expiresOn ?? end,
      },
      ...(valueChanged ? { secret: p.value } : {}),
    })
    res[cur ? 'changed' : 'added'].push(p.key)
  }
  if (opts.replace) {
    const keep = new Set(pairs.map((p) => p.key))
    for (const s of existing.values())
      if (!keep.has(s.key)) {
        changes.push({ remove: s.id, rev: s.rev })
        res.removed.push(s.key)
      }
  }
  await vault.commit(changes)
  return res
}

export async function readVariables(vault: Vault, environmentId: string): Promise<EnvPair[]> {
  const vars = variables(vault.data, environmentId)
  const values = await vault.readSecrets(vars.filter((v) => v.hasSecret).map((v) => v.id))
  return vars.map((v) => ({ key: v.key, value: values.get(v.id) ?? '', note: v.note }))
}

export async function renderDotenv(vault: Vault, app: App, env: Rec<Environment>): Promise<string> {
  return formatDotenv(await readVariables(vault, env.id), `${app.name}, ${env.name}. Written by Vibehangar.`)
}

/** Deletes an app with everything that only belongs to it. Shared services and domains are unlinked. */
export async function deleteApp(vault: Vault, appId: string): Promise<void> {
  await vault.sync()
  const d = vault.data
  const changes: Change[] = [{ remove: appId }]
  for (const r of [...d.environments, ...d.secrets, ...d.files, ...d.tasks, ...d.icons]) if (r.appId === appId) changes.push({ remove: r.id })
  for (const r of [...d.services, ...d.domains])
    if (r.appIds.includes(appId)) changes.push({ id: r.id, put: { ...r, appIds: r.appIds.filter((x) => x !== appId) } })
  await vault.commit(changes)
}

export async function deleteEnvironment(vault: Vault, id: string): Promise<void> {
  await vault.sync()
  const d = vault.data
  const changes: Change[] = [{ remove: id }, ...variables(d, id).map((s) => ({ remove: s.id }))]
  for (const x of d.domains) if (x.environmentId === id) changes.push({ id: x.id, put: { ...x, environmentId: undefined } })
  await vault.commit(changes)
}

export async function deleteService(vault: Vault, id: string): Promise<void> {
  await vault.sync()
  const d = vault.data
  const changes: Change[] = [{ remove: id }]
  for (const s of d.secrets) if (s.serviceId === id) changes.push({ id: s.id, put: { ...s, serviceId: undefined } })
  for (const e of d.environments) if (e.hostId === id) changes.push({ id: e.id, put: { ...e, hostId: undefined } })
  await vault.commit(changes)
}

/**
 * Brings an item back from the trash: with everything that was deleted in the same step because it was inside it, linked
 * again to what it was linked to, and together with the app and environment it belongs to when those are gone as well.
 * Returns how many items came back.
 */
export async function restoreDeleted(vault: Vault, id: string): Promise<number> {
  const items = new Map<string, Revision>()
  const links: { id: string; fix: (now: Entity) => Entity }[] = []
  const bring = async (id: string, inside: boolean): Promise<void> => {
    if (items.has(id) || vault.get(id)) return
    const open = async (query: string) => (await Promise.all((await vault.api.json<Revision[]>('GET', `/revisions?${query}`)).map((r) => vault.openRevision(r).then((was) => [{ ...r, was }], () => [])))).flat()
    const all = await open(`with=${id}`)
    const me = all.find((x) => x.recordId === id) ?? (await open(`id=${id}`))[0]
    if (!me) throw new Error('That item is no longer in the trash.')
    items.set(id, me)
    for (const r of all) {
      const { recordId, deleted, was } = r
      if (recordId === id) continue
      if (deleted) {
        if (inside && (('appId' in was && was.appId === id) || ('environmentId' in was && was.kind === 'secret' && was.environmentId === id))) items.set(recordId, r)
      } else if ('appIds' in was && was.appIds.includes(id)) links.push({ id: recordId, fix: (x) => ('appIds' in x && !x.appIds.includes(id) ? { ...x, appIds: [...x.appIds, id] } : x) })
      else if (was.kind === 'domain' && was.environmentId === id) links.push({ id: recordId, fix: (x) => (x.kind === 'domain' && !x.environmentId ? { ...x, environmentId: id } : x) })
      else if (was.kind === 'secret' && was.serviceId === id) links.push({ id: recordId, fix: (x) => (x.kind === 'secret' && !x.serviceId ? { ...x, serviceId: id } : x) })
      else if (was.kind === 'environment' && was.hostId === id) links.push({ id: recordId, fix: (x) => (x.kind === 'environment' && !x.hostId ? { ...x, hostId: id } : x) })
    }
    if ('appId' in me.was && me.was.appId) await bring(me.was.appId, false)
    if (me.was.kind === 'secret') await bring(me.was.environmentId, false)
  }
  await bring(id, true)
  await vault.restore([...items.values()])
  const fixed = new Map<string, Entity>()
  for (const { id, fix } of links) {
    const now = fixed.get(id) ?? vault.get(id)
    const next = now && fix(now)
    if (next && next !== now) fixed.set(id, next)
  }
  await vault.commit([...fixed].map(([id, put]) => ({ id, put })))
  return items.size
}

/** Deletes any record, taking care of whatever depends on it. */
export async function deleteRecord(vault: Vault, id: string): Promise<void> {
  const r = vault.get(id)
  if (!r) throw new Error('That item no longer exists.')
  if (r.kind === 'settings') throw new Error('Settings cannot be deleted.')
  if (r.kind === 'app') return deleteApp(vault, id)
  if (r.kind === 'environment') return deleteEnvironment(vault, id)
  if (r.kind === 'service') return deleteService(vault, id)
  if (r.kind === 'connection') return void (await vault.commit([{ remove: id }, ...vault.data.live.filter((l) => l.connectionId === id).map((l) => ({ remove: l.id, live: true as const }))]))
  await vault.commit([{ remove: id }])
}
