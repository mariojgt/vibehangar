import { iconOf, saveIcon } from './icon.ts'
import { newId } from './crypto.ts'
import type { EnvPair } from './dotenv.ts'
import type { Unseen } from './leaks.ts'
import type { App, Copy, Data, EnvType, Needs, PhoneOs, Phones, Rec } from './model.ts'
import { linkProvider, setVariables, uniqueSlug } from './ops.ts'
import { PROVIDER } from './providers.ts'
import type { Change, Vault } from './vault.ts'

export interface ScanEnv {
  file: string
  name: string
  type: EnvType
  url?: string
  pairs: EnvPair[]
  /** When the file was last changed. */
  changed: number
}
export interface Scan {
  dir: string
  name: string
  description?: string
  repo?: string
  /** Time of the last commit. */
  worked?: number
  stack: string[]
  setup?: string
  envs: ScanEnv[]
  providers: string[]
  domains: { name: string; env?: string }[]
  files: { path: string; purpose: string }[]
  /** The file that is most likely the icon of the app, and when it was last changed. */
  icon?: { path: string; changed: number }
  /** Keys the code or a .env.example asks for that no real .env file has. */
  missing: string[]
  /** Links called .env that lead to something outside of the project. What is there was not read. */
  left: { file: string; to: string }[]
  needs: Needs
  /** The notes and settings files of the project, to see which other apps they mention. Never saved. */
  said: { file: string; text: string }[]
  /** Places that could not be searched for keys, or not all of them. */
  unseen: Unseen[]
}

/** Where a project is. */
export interface Place {
  computer: string
  path: string
  /** Whether a folder that is saved with an app is this one. People also type it with ~ or with a slash at the end. */
  is(saved: string): boolean
  exists(path: string): boolean
}

/** Versions come from the code. What the user typed in, such as the App Store number, stays. */
function knownPhones(saved: Phones = {}, found: Phones): Phones {
  const merge = (os: PhoneOs) => (saved[os] || found[os] ? { [os]: { ...saved[os], ...Object.fromEntries(Object.entries(found[os] ?? {}).filter(([, v]) => v)) } } : {})
  return { ...merge('android'), ...merge('ios') }
}

/** The app that is saved with this folder. Another computer can have a different project in the same place, so then the repository has to agree. */
export function byFolder(d: Data, place: Place, repo?: string): Rec<App> | undefined {
  const here = (c: Copy) => c.computer === place.computer
  const known = (a: App) => !a.copies?.length || a.copies.some(here) || !repo || !a.repos?.length || a.repos.some((r) => r.url === repo)
  return d.apps.find((a) => a.copies?.some((c) => here(c) && place.is(c.path))) ?? d.apps.find((a) => !!a.localPath && place.is(a.localPath) && known(a))
}

/**
 * The app that a folder belongs to. Its name alone says little, since many folders are called "app" or "api": it only
 * counts for an app that was typed in by hand, without a folder, and not when the repositories are different. A page
 * cannot tell where a folder is. There the name also finds an app that has no repository, if the project has none either.
 * `taken` are the apps that other folders of the same scan belong to.
 */
export function appFor(d: Data, s: Scan, place?: Place, taken?: Set<string>): Rec<App> | undefined {
  const byRepo = s.repo ? d.apps.filter((a) => a.repos?.some((r) => r.url === s.repo)) : []
  const name = s.name.toLowerCase()
  const noRepo = !s.repo && !place
  return (place && byFolder(d, place, s.repo)) ?? byRepo[0]
    ?? d.apps.find((a) => a.name.toLowerCase() === name && !taken?.has(a.id) && (!a.localPath || (noRepo && !a.repos?.length)) && !(s.repo && a.repos?.length))
}

export interface SaveOptions {
  place?: Place
  readFile?: (path: string) => Uint8Array<ArrayBuffer> | Promise<Uint8Array<ArrayBuffer>>
  /** Reads the icon as a picture that can be saved. Nothing when it cannot be used. */
  readIcon?: (path: string) => string | undefined | Promise<string | undefined>
  taken?: Set<string>
}

/**
 * Saves a scan. Safe to run again: it updates what it created and never clears what you typed in. A value that is
 * different from the saved one only replaces it when the file is the newer of the two. Signing keys and the like are
 * only saved when `readFile` is there to read them. Without a `place`, where the app is stays as it was.
 */
export async function saveScan(vault: Vault, s: Scan, { place, readFile, readIcon, taken }: SaveOptions): Promise<{ appId: string; log: string[] }> {
  const log: string[] = []
  const d = vault.data
  const existing = appFor(d, s, place, taken)
  const moved = existing ? undefined : d.apps.find((a) => a.name.toLowerCase() === s.name.toLowerCase())
  const secrets = vault.scopes.secrets !== 'none'
  const appId = existing?.id ?? newId()
  const changes: Change[] = []
  // A second copy of the same repository on one computer does not take over from the first.
  const here = place && existing?.copies?.find((c) => c.computer === place.computer)
  const first = existing?.copies?.length ? here?.path : existing?.localPath
  const path = !place ? existing?.localPath : first && place.exists(first) ? first : place.path
  const copies: Copy[] | undefined = !place ? existing?.copies : [
    ...(existing?.copies ?? []).filter((c) => c !== here),
    { computer: place.computer, path: path!, seen: Date.now(), worked: Math.max(here?.worked ?? 0, s.worked ?? 0) || undefined },
  ]
  // What was found before in a place that could not be looked at this time still counts.
  const blind = new Set<Unseen>(s.unseen.includes('git') ? [...s.unseen, 'repo', 'history', 'next'] : s.unseen)
  const older = existing?.needs?.leaks?.filter((x) => blind.has(x.where) && x.where !== 'code')
  const needs: Needs = older?.length ? { ...s.needs, leaks: [...(s.needs.leaks ?? []), ...older] } : s.needs
  const app: App = existing
    ? {
        ...existing, localPath: path, copies, needs, phones: knownPhones(existing.phones, s.needs.phones), description: existing.description || s.description, setup: existing.setup || s.setup,
        stack: existing.stack?.length ? existing.stack : s.stack, repos: existing.repos?.length || !s.repo ? existing.repos : [{ url: s.repo }],
      }
    : {
        kind: 'app', name: s.name, slug: uniqueSlug(d, s.name), status: s.envs.some((e) => e.type === 'production') || s.domains.length ? 'live' : 'building',
        description: s.description, stack: s.stack, repos: s.repo ? [{ url: s.repo }] : [], localPath: path, copies, setup: s.setup, needs, phones: s.needs.phones,
      }
  changes.push({ id: appId, put: app })
  const pending = new Map<string, string>()
  for (const p of s.providers) linkProvider(d, appId, p, pending, newId, changes)

  const envIds = new Map<string, string>()
  for (const e of s.envs) {
    const mine = d.environments.filter((x) => x.appId === appId)
    const named = mine.find((x) => x.name.toLowerCase() === e.name.toLowerCase())
    const cur = mine.find((x) => x.envFile === e.file) ?? (named && !named.envFile ? named : undefined)
    const id = cur?.id ?? newId()
    envIds.set(e.name, id)
    if (!cur) changes.push({ id, put: { kind: 'environment', appId, name: named ? e.file : e.name, type: e.type, envFile: e.file, url: e.url } })
    else if (!cur.envFile) changes.push({ id, put: { ...cur, envFile: e.file } })
  }
  for (const x of s.domains) {
    const cur = d.domains.find((y) => y.name === x.name)
    if (!cur) changes.push({ put: { kind: 'domain', name: x.name, appIds: [appId], environmentId: x.env ? envIds.get(x.env) : undefined } })
    else if (!cur.appIds.includes(appId)) changes.push({ id: cur.id, put: { ...cur, appIds: [...cur.appIds, appId] } })
  }
  await vault.commit(changes)
  log.push(existing ? 'Updated the app' : 'Added the app')
  if (moved) log.push(`There already was an app called ${moved.name}, in ${moved.localPath ?? 'another repository'}, so this is a new one. If you only moved the folder, delete the new one, correct the folder of the other, and scan again`)
  if (s.providers.length) log.push(`Linked ${s.providers.map((p) => PROVIDER.get(p)!.name).join(', ')}`)

  // A picture that somebody chose stays. One from an earlier scan follows its file.
  const icon = iconOf(vault.data, appId)
  if (s.icon && readIcon && (!icon || (icon.from === s.icon.path && s.icon.changed > icon.updatedAt))) {
    const image = await readIcon(s.icon.path)
    if (image && image !== icon?.image) {
      await saveIcon(vault, appId, image, s.icon.path)
      log.push(`Took the icon from ${s.icon.path}`)
    }
  }

  if (!secrets && s.envs.length) log.push('Skipped .env values: this token has no secrets access')
  if (secrets) {
    for (const e of s.envs) {
      const r = await setVariables(vault, vault.get(envIds.get(e.name)!)!, e.pairs, { newId, keep: (p, saved) => !p.value || e.changed <= saved.changedAt })
      log.push(`${e.file}: ${r.added.length} added, ${r.changed.length} changed, ${r.unchanged.length} the same`)
      if (r.kept.length) log.push(`${e.file}: kept the saved value of ${r.kept.join(', ')}, because the file is older or has it empty. To take over the file, paste it under Variables or use env push`)
    }
    if (readFile)
      for (const f of s.files) {
        const name = f.path.split('/').pop()!
        if (vault.data.files.some((x) => x.appId === appId && x.path === f.path)) continue
        await vault.uploadFile({ appId, name, purpose: f.purpose, path: f.path }, await readFile(f.path))
        log.push(`Saved ${f.path}`)
      }
  }
  return { appId, log }
}
