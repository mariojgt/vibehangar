import { existsSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { newId } from '../shared/crypto.ts'
import { parseDotenv, type EnvPair } from '../shared/dotenv.ts'
import { findFrameworks, packagesIn } from '../shared/frameworks.ts'
import type { App, Copy, Data, EnvType, Needs, PhoneOs, Phones, Rec } from '../shared/model.ts'
import { repoUrl } from '../shared/model.ts'
import { linkProvider, setVariables, uniqueSlug } from '../shared/ops.ts'
import { PROVIDER, providerForKey, providerForPackage } from '../shared/providers.ts'
import { appNeeds, type AppNeeds } from '../shared/needs.ts'
import type { Change, Vault } from '../shared/vault.ts'
import { computerName, expand, folderOf, readEnd, readSmallFile, within } from './files.ts'
import { checkTools, type ToolCheck } from './machine.ts'
import { findAi } from './ai.ts'
import { findLeaks, keyFinder } from './leaks.ts'
import { findNeeds, inside, json, ls, ownRepo, packageManager, read, SKIP, TESTS, texts } from './needs.ts'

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
  /** Keys the code or a .env.example asks for that no real .env file has. */
  missing: string[]
  /** Links called .env that lead to something outside of the project. What is there was not read. */
  left: { file: string; to: string }[]
  needs: Needs
}

const MARKERS = ['.git', 'package.json', 'composer.json', 'Cargo.toml', 'pyproject.toml', 'requirements.txt', 'go.mod', 'pubspec.yaml', 'Gemfile', 'CMakeLists.txt', 'Dockerfile', 'mix.exs', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'Package.swift', 'deno.json', 'deno.jsonc', 'project.godot', 'hugo.toml', 'Pipfile']

const isEnvFile = (n: string) => /^\.env(\.[\w.-]+)?$/.test(n) && !/\.(example|sample|template|tpl|stub|defaults?|dist|vault|keys|schema)$/.test(n)
const isProject = (dir: string) => MARKERS.some((m) => existsSync(join(dir, m))) || ls(dir).some((f) => f.isFile() && isEnvFile(f.name))

/** Folders of a person in which nobody keeps projects. A Mac also asks for permission before a program may look into some of them. */
const PERSONAL = new Set(['Library', 'Applications', 'AppData', 'Music', 'Movies', 'Pictures', 'Videos', 'Public', 'Templates'])
/** How many levels of folders below a project are read. */
const PROJECT_DEPTH = 5
/** So that a search through a folder with very much in it comes to an end. */
const MAX_FOLDERS = 30_000

/**
 * The folder itself when it is a repository, otherwise the projects up to four levels inside it. Inside a project, a
 * folder is only another one when it is a repository of its own. The home folder is never a project, whatever lies in it.
 */
export function findProjects(root: string, depth = 4): string[] {
  const home = existsSync(homedir()) ? realpathSync(homedir()) : ''
  const out: string[] = []
  let left = MAX_FOLDERS
  const look = (dir: string, depth: number, within: boolean): void => {
    const isHome = (dir === root ? realpathSync(dir) : dir) === home
    const repo = !isHome && ownRepo(dir)
    const project = repo || (!isHome && !within && isProject(dir))
    if (project) out.push(dir)
    // What a scan of this project leaves out has to be found here.
    if (project) depth = Math.max(depth, PROJECT_DEPTH)
    if (!depth || (repo && dir === root)) return
    for (const e of ls(dir))
      if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name) && !(isHome && PERSONAL.has(e.name)) && left-- > 0) look(join(dir, e.name), isHome ? depth : depth - 1, within || project)
  }
  if (existsSync(root)) look(root, depth, false)
  return out
}

/**
 * Where the links in a project may lead: the project, the repository it is a part of, and when it is a worktree, the
 * repository that one belongs to. Both of those have to name each other, because anybody can write a file called .git.
 */
function homeOf(dir: string): string[] {
  const me = realpathSync(dir)
  const roots = [me]
  const git = gitOf(me)
  const back = read(join(git.own, 'gitdir'))?.trim()
  if (git.own !== git.shared && back && existsSync(back) && realpathSync(back) === join(me, '.git')) roots.push(dirname(realpathSync(git.shared)))
  if (!existsSync(join(me, '.git')))
    for (let at = dirname(me); dirname(at) !== at; at = dirname(at))
      if (existsSync(join(at, '.git'))) {
        // Some people keep their whole home folder in git.
        if (at !== realpathSync(homedir()) && !within(at, realpathSync(homedir()))) roots.push(at)
        break
      }
  return roots
}

/** Some projects link their .env to one that several folders share. Says where a link leads that is not that. */
function envLink(path: string, folders: string[]): string | undefined {
  const to = realpathSync(path)
  return statSync(to).isFile() && isEnvFile(basename(to)) && folders.some((f) => within(f, to)) ? undefined : to
}

function walk(dir: string, depth: number, folders: string[], visit: (path: string, name: string) => void, left: (path: string, to: string) => void): void {
  for (const e of ls(dir)) {
    const path = join(dir, e.name)
    if (e.isDirectory()) {
      if (depth > 0 && !e.name.startsWith('.') && !SKIP.has(e.name) && !ownRepo(path)) walk(path, depth - 1, folders, visit, left)
    } else if (e.isFile()) visit(path, e.name)
    else if (e.isSymbolicLink() && isEnvFile(e.name) && existsSync(path)) {
      const to = envLink(path, folders)
      if (to) left(path, to)
      else visit(path, e.name)
    }
  }
}

const HOST_FILES: [string, string][] = [
  ['vercel.json', 'vercel'], ['.vercel/project.json', 'vercel'], ['netlify.toml', 'netlify'], ['wrangler.toml', 'cloudflare'],
  ['wrangler.jsonc', 'cloudflare'], ['wrangler.json', 'cloudflare'], ['fly.toml', 'fly'], ['render.yaml', 'render'],
  ['railway.json', 'railway'], ['railway.toml', 'railway'], ['amplify.yml', 'aws'], ['serverless.yml', 'aws'], ['cdk.json', 'aws'], ['samconfig.toml', 'aws'], ['azure.yaml', 'azure'], ['cloudbuild.yaml', 'google-cloud'], ['.gitlab-ci.yml', 'gitlab'], ['bitbucket-pipelines.yml', 'bitbucket'], ['.circleci/config.yml', 'circleci'], ['codecov.yml', 'codecov'], ['convex.json', 'convex'], ['appwrite.json', 'appwrite'], ['trigger.config.ts', 'trigger-dev'], ['sentry.properties', 'sentry'], ['shopify.app.toml', 'shopify'], ['infisical.json', 'infisical'], ['doppler.yaml', 'doppler'], ['supabase/config.toml', 'supabase'], ['eas.json', 'expo'], ['.do/app.yaml', 'digitalocean'], ['firebase.json', 'firebase'],
]
const KEY_FILES: [RegExp, string][] = [
  [/\.(jks|keystore)$/i, 'Android signing key'], [/\.p8$/i, 'Apple API key'], [/\.(p12|pfx)$/i, 'Signing certificate'],
  [/\.mobileprovision$/i, 'Apple provisioning profile'], [/^google-services\.json$/, 'Firebase config (Android)'],
  [/^GoogleService-Info\.plist$/, 'Firebase config (iOS)'], [/service[-_]?account.*\.json$/i, 'Google service account'],
  [/^key(store)?\.properties$/, 'Android signing settings'],
]

/** Up to two folders down, as in a repository with a folder for the server and one for the site. Tests and examples say nothing about the project. */
const near = (path?: string): boolean => {
  const at = path?.split('/') ?? []
  return at.length > 0 && at.length <= 3 && !at.slice(0, -1).some((x) => TESTS.test(x))
}
/** Plugins and themes for WordPress say what they are in the first lines of a file. */
function wordpressPart(dir: string, paths: string[]): string | undefined {
  const says = (file: string, what: RegExp) => what.test((read(join(dir, file)) ?? '').slice(0, 8192))
  if (paths.includes('style.css') && says('style.css', /^[ \t/*]*Theme Name:/im)) return 'wp:theme'
  return paths.filter((x) => /^[^/]+\.php$/.test(x)).slice(0, 30).some((x) => says(x, /^[ \t/*#@]*Plugin Name:/im)) ? 'wp:plugin' : undefined
}

function envName(file: string): { name: string; type: EnvType } {
  const suffix = basename(file).replace(/^\.env\.?/, '').replace(/\.?local$/, '')
  const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''
  const type: EnvType = /^(|dev|development)$/.test(suffix) ? 'local' : /^prod/.test(suffix) ? 'production' : /^(stag|preview)/.test(suffix) ? 'staging' : 'other'
  const name = type === 'local' ? 'local' : type === 'production' ? 'production' : suffix
  return { name: dir ? `${dir} ${name}` : name, type }
}

/** The public site address in a *_URL style variable, ignoring local and provider-owned hosts. */
function siteHost(p: EnvPair): string | undefined {
  if (!/(^|_)(APP|SITE|BASE|WEB|WEBSITE|FRONTEND|PUBLIC|HOME|MARKETING)_?(URL|DOMAIN|HOST|ORIGIN)$/.test(p.key)) return undefined
  try {
    const h = new URL(/^https?:/.test(p.value) ? p.value : `https://${p.value}`).hostname
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(h) && !/\.(test|local|localhost|internal|example)$|(^|\.)example\.(com|org)$/.test(h) ? h : undefined
  } catch {
    return undefined
  }
}
const PLATFORM_HOST = /\.(vercel\.app|netlify\.app|pages\.dev|workers\.dev|supabase\.co|fly\.dev|onrender\.com|railway\.app|github\.io|ngrok[\w.-]*|herokuapp\.com|r2\.dev)$/

function setupGuide(dir: string, pkg: Record<string, unknown>): string | undefined {
  const readme = read(join(dir, 'README.md')) ?? read(join(dir, 'readme.md'))
  const lines = readme?.split('\n') ?? []
  let fence = false
  const heads = lines.flatMap((l, i) => {
    if (/^\s*```/.test(l)) fence = !fence
    const m = fence ? null : /^(#{1,4})\s+(.*)$/.exec(l)
    return m ? [{ i, level: m[1]!.length, text: m[2]! }] : []
  })
  const at = heads.findIndex((h) => /\b(set ?up|getting started|install|quick ?start|local development|run(ning)? (it )?locally|development)\b/i.test(h.text))
  if (at !== -1) {
    const end = heads.slice(at + 1).find((h) => h.level <= heads[at]!.level)?.i ?? lines.length
    const text = lines.slice(heads[at]!.i + 1, end).join('\n').trim()
    if (text.length > 20) return text.slice(0, 6000)
  }
  const scripts = texts(pkg.scripts)
  const pm = packageManager(dir, pkg)
  const steps = [
    existsSync(join(dir, 'composer.json')) && 'composer install',
    existsSync(join(dir, 'package.json')) && `${pm} install`,
    (scripts.dev || scripts.start) && `${pm} run ${scripts.dev ? 'dev' : 'start'}`,
  ].filter(Boolean)
  return steps.length ? `\`\`\`\n${steps.join('\n')}\n\`\`\`` : undefined
}

/** Where git keeps its data about this folder, and what all worktrees share. */
function gitOf(dir: string): { own: string; shared: string } {
  const git = join(dir, '.git')
  // In a worktree or a submodule .git is a file that says where the real one is.
  const at = statSync(git, { throwIfNoEntry: false })?.isFile() ? /^gitdir:[ \t]*(.+)$/m.exec(read(git) ?? '')?.[1]?.trim() : undefined
  if (!at) return { own: git, shared: git }
  const own = resolve(dir, at)
  const common = read(join(own, 'commondir'))?.trim()
  return { own, shared: common ? resolve(own, common) : own }
}

/** The time of the last commit that was made in this copy. Git writes every step down, newest last. */
function lastCommit(dir: string): number | undefined {
  const lines = (readEnd(join(gitOf(dir).own, 'logs/HEAD'), 200_000) ?? '').split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^[0-9a-f]{40,64} [0-9a-f]{40,64} .*> (\d{9,11}) [+-]\d{4}\tcommit/.exec(lines[i]!)
    if (m && Number(m[1]) * 1000 <= Date.now()) return Number(m[1]) * 1000
  }
  return undefined
}

function remoteOf(dir: string): string | undefined {
  let here = false
  for (const line of (read(join(gitOf(dir).shared, 'config')) ?? '').split('\n')) {
    if (/^[ \t]*\[/.test(line)) here = line.trim().startsWith('[remote "origin"]')
    const url = here && /^[ \t]*url[ \t]*=[ \t]*(\S+)/.exec(line)?.[1]
    if (url) return repoUrl(url)
  }
  return undefined
}

/** Reads one project folder. Nothing leaves this process until importScan saves it, encrypted. */
export function scanProject(dir: string): Scan {
  const folders = homeOf(dir)
  const git = { repo: remoteOf(dir), worked: lastCommit(dir) }
  return { ...inside(folders, () => readProject(dir, folders)), ...git }
}
function readProject(dir: string, folders: string[]): Omit<Scan, 'repo' | 'worked'> {
  const pkg = json(join(dir, 'package.json'))
  const composer = json(join(dir, 'composer.json'))
  const packages = new Set<string>()
  const files: Scan['files'] = []
  const envs: ScanEnv[] = []
  const example = new Map<string, string>()
  const seen = new Map<string, string>()
  const paths: string[] = []
  const rel = (p: string) => relative(dir, p).split(sep).join('/')

  const left: Scan['left'] = []

  walk(dir, PROJECT_DEPTH, folders, (path, name) => {
    const at = rel(path)
    paths.push(at)
    if (!seen.has(name) || at.split('/').length < seen.get(name)!.split('/').length) seen.set(name, at)
    if (name === 'package.json' || name === 'composer.json') {
      const j = json(path)
      for (const f of ['dependencies', 'devDependencies', 'require']) for (const k of Object.keys((j[f] as object | undefined) ?? {})) packages.add(k)
    } else if (/^(requirements[\w.-]*\.txt|pyproject\.toml|Pipfile|Gemfile|go\.mod|Cargo\.toml|pubspec\.yaml|mix\.exs|pom\.xml|build\.gradle(\.kts)?)$/.test(name)) for (const x of packagesIn(name, read(path) ?? '')) packages.add(x)
    else if (isEnvFile(name)) {
      const file = rel(path)
      envs.push({ file, ...envName(file), pairs: parseDotenv(read(path) ?? ''), changed: statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0 })
    } else if (/^\.env\.(example|sample|template)$/.test(name)) for (const p of parseDotenv(read(path) ?? '')) example.set(p.key, example.get(p.key) || p.value)
    else {
      const kind = KEY_FILES.find(([re]) => re.test(name))
      if (kind) files.push({ path: rel(path), purpose: kind[1] })
    }
  }, (path, to) => left.push({ file: rel(path), to }))
  envs.sort((a, b) => a.file.length - b.file.length || a.file.localeCompare(b.file))
  const used = new Set<string>()
  for (const e of envs) {
    if (used.has(e.name)) e.name = e.file
    used.add(e.name)
  }

  const keys = keyFinder(envs, example)
  const needs: Needs = { ...findNeeds(dir, { seen, paths, example, pairs: envs.flatMap((e) => e.pairs), files, see: keys.see }), ai: findAi(dir) }
  const leaks = findLeaks(dir, { envs, files, keys, named: new Set(needs.ai?.exposed.map((x) => x.file)), isEnvFile })
  if (leaks.length) needs.leaks = leaks
  const providers = new Set<string>()
  for (const k of [...envs.flatMap((e) => e.pairs.map((p) => p.key)), ...example.keys(), ...needs.keys.map((x) => x.key)]) {
    const p = providerForKey(k)
    if (p) providers.add(p.id)
  }
  for (const n of packages) {
    const p = providerForPackage(n.replace(/^(py|rb|go|rs|dart|ex|jvm):(github\.com\/)?/, ''))
    if (p) providers.add(p.id)
  }
  for (const [f, id] of HOST_FILES) if (existsSync(join(dir, f))) providers.add(id)

  const domains = new Map<string, string | undefined>()
  for (const e of envs)
    for (const p of e.pairs) {
      const h = siteHost(p)
      if (!h) continue
      e.url ??= `https://${h}`
      if (!PLATFORM_HOST.test(h)) domains.set(h.replace(/^www\./, ''), e.name)
    }
  const cname = (read(join(dir, 'CNAME')) ?? read(join(dir, 'public/CNAME')))?.trim()
  if (cname && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(cname)) {
    domains.set(cname.toLowerCase().replace(/^www\./, ''), undefined)
    providers.add('github-pages')
  }

  const wordpress = wordpressPart(dir, paths)
  if (wordpress) packages.add(wordpress)

  const have = new Set(envs.flatMap((e) => e.pairs.map((p) => p.key)))
  const description = [pkg.description, composer.description].find((x): x is string => typeof x === 'string' && !!x && !/skeleton application/i.test(x))

  return {
    dir, name: basename(dir), description, left, stack: findFrameworks(packages, (f) => existsSync(join(dir, f)) || near(seen.get(f)), paths.filter(near)), setup: setupGuide(dir, pkg), envs,
    providers: [...providers], domains: [...domains].map(([name, env]) => ({ name, env })), files,
    missing: needs.keys.filter((k) => ![k.key, ...(k.or ?? [])].some((x) => have.has(x))).map((k) => k.key), needs,
  }
}

/** Versions come from the code. What the user typed in, such as the App Store number, stays. */
function knownPhones(saved: Phones = {}, found: Phones): Phones {
  const merge = (os: PhoneOs) => (saved[os] || found[os] ? { [os]: { ...saved[os], ...Object.fromEntries(Object.entries(found[os] ?? {}).filter(([, v]) => v)) } } : {})
  return { ...merge('android'), ...merge('ios') }
}

/** A folder can be typed in with ~ or with a slash at the end. */
const sameFolder = (saved: string | undefined, dir: string) => !!saved && expand(saved) === dir

/** The app that is saved with this folder. Another computer can have a different project in the same place, so then the repository has to agree. */
function byFolder(d: Data, dir: string, repo?: string): Rec<App> | undefined {
  const here = computerName()
  const known = (a: App) => !a.copies?.length || a.copies.some((c) => c.computer === here) || !repo || !a.repos?.length || a.repos.some((r) => r.url === repo)
  return d.apps.find((a) => a.copies?.some((c) => c.computer === here && sameFolder(c.path, dir))) ?? d.apps.find((a) => sameFolder(a.localPath, dir) && known(a))
}

/**
 * The app that a folder belongs to. Its name alone says little, since many folders are called "app" or "api": it only
 * counts for an app that was typed in by hand, without a folder, and not when the repositories are different.
 */
function appFor(d: Data, s: Scan): Rec<App> | undefined {
  const byRepo = s.repo ? d.apps.filter((a) => a.repos?.some((r) => r.url === s.repo)) : []
  const name = s.name.toLowerCase()
  return byFolder(d, s.dir, s.repo) ?? byRepo[0] ?? d.apps.find((a) => !a.localPath && a.name.toLowerCase() === name && !(s.repo && a.repos?.length))
}

/**
 * Saves a scan. Safe to run again: it updates what it created and never clears what you typed in. A value that is
 * different from the saved one only replaces it when the file is the newer of the two.
 */
export async function importScan(vault: Vault, s: Scan, opts: { files?: boolean } = {}): Promise<string[]> {
  const log: string[] = []
  const d = vault.data
  const existing = appFor(d, s)
  const moved = existing ? undefined : d.apps.find((a) => a.name.toLowerCase() === s.name.toLowerCase())
  const secrets = vault.scopes.secrets !== 'none'
  const appId = existing?.id ?? newId()
  const changes: Change[] = []
  // A second copy of the same repository on one computer does not take over from the first.
  const here = existing?.copies?.find((c) => c.computer === computerName())
  const first = existing?.copies?.length ? here?.path : existing?.localPath
  const path = first && existsSync(first) ? first : s.dir
  const copies: Copy[] = [...(existing?.copies ?? []).filter((c) => c !== here), { computer: computerName(), path, seen: Date.now(), worked: Math.max(here?.worked ?? 0, s.worked ?? 0) || undefined }]
  const app: App = existing
    ? {
        ...existing, localPath: path, copies, needs: s.needs, phones: knownPhones(existing.phones, s.needs.phones), description: existing.description || s.description, setup: existing.setup || s.setup,
        stack: existing.stack?.length ? existing.stack : s.stack, repos: existing.repos?.length || !s.repo ? existing.repos : [{ url: s.repo }],
      }
    : {
        kind: 'app', name: s.name, slug: uniqueSlug(d, s.name), status: s.envs.some((e) => e.type === 'production') || s.domains.length ? 'live' : 'building',
        description: s.description, stack: s.stack, repos: s.repo ? [{ url: s.repo }] : [], localPath: s.dir, copies, setup: s.setup, needs: s.needs, phones: s.needs.phones,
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

  if (!secrets && s.envs.length) log.push('Skipped .env values: this token has no secrets access')
  if (secrets) {
    for (const e of s.envs) {
      const r = await setVariables(vault, vault.get(envIds.get(e.name)!)!, e.pairs, { newId, keep: (p, saved) => !p.value || e.changed <= saved.changedAt })
      log.push(`${e.file}: ${r.added.length} added, ${r.changed.length} changed, ${r.unchanged.length} the same`)
      if (r.kept.length) log.push(`${e.file}: kept the saved value of ${r.kept.join(', ')}, because the file is older or has it empty. To take over the file, use env push`)
    }
    if (opts.files)
      for (const f of s.files) {
        const name = basename(f.path)
        if (vault.data.files.some((x) => x.appId === appId && x.path === f.path)) continue
        await vault.uploadFile({ appId, name, purpose: f.purpose, path: f.path }, readSmallFile(join(s.dir, f.path)))
        log.push(`Saved ${f.path}`)
      }
  }
  return log
}

export interface AppCheck extends AppNeeds {
  /** The app's folder is on this computer, so its code was read again just now. */
  here: boolean
  tools: ToolCheck[]
  envFiles: { file: string; environment: string; exists: boolean }[]
}
/** What an app still needs, and whether this computer can run it. Saves nothing. */
export async function checkApp(d: Data, app: Rec<App>): Promise<AppCheck> {
  const folder = folderOf(app)
  const here = !!folder && existsSync(folder)
  const r = appNeeds(d, app, here ? scanProject(folder).needs : app.needs)
  const files = here ? d.environments.filter((e) => e.appId === app.id && e.type === 'local' && d.secrets.some((s) => s.environmentId === e.id)) : []
  return {
    ...r, here, tools: await checkTools(r.scan?.tools ?? []),
    envFiles: files.map((e) => ({ file: e.envFile ?? '.env', environment: e.name, exists: existsSync(join(folder!, e.envFile ?? '.env')) })),
  }
}

/** The projects in a folder, and the app each one belongs to, if it was added. */
export function projectsIn(d: Data, root: string): { dir: string; name: string; repo?: string; app?: Rec<App> }[] {
  return findProjects(root).map((dir) => {
    const repo = remoteOf(dir)
    return { dir, name: basename(dir), repo, app: byFolder(d, dir, repo) ?? (repo ? d.apps.find((a) => a.repos?.some((r) => r.url === repo)) : undefined) }
  })
}
