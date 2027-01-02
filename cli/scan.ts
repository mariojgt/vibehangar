import { parseDotenv, type EnvPair } from '../shared/dotenv.ts'
import { findFrameworks, packagesIn } from '../shared/frameworks.ts'
import type { Scan, ScanEnv } from '../shared/import.ts'
import { exampleKeys, withoutKeys } from '../shared/leaks.ts'
import { repoUrl, type EnvType, type Leak, type Needs } from '../shared/model.ts'
import { providerForKey, providerForPackage } from '../shared/providers.ts'
import { isLent } from '../shared/registry.ts'
import { findAi } from './ai.ts'
import { basename, dirname, exists, home, join, readEnd, realPath, relative, resolve, sep, stat, within } from './disk.ts'
import { findLeaks, keyFinder } from './leaks.ts'
import { findIcon } from './find-icon.ts'
import { findNeeds, inside, json, ls, ownRepo, packageManager, read, SKIP, TESTS, texts } from './needs.ts'

const MARKERS = ['.git', 'package.json', 'composer.json', 'Cargo.toml', 'pyproject.toml', 'requirements.txt', 'go.mod', 'pubspec.yaml', 'Gemfile', 'CMakeLists.txt', 'Dockerfile', 'mix.exs', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'Package.swift', 'deno.json', 'deno.jsonc', 'project.godot', 'hugo.toml', 'Pipfile']

export const isEnvFile = (n: string): boolean => /^\.env(\.[\w.-]+)?$/.test(n) && !/\.(example|sample|template|tpl|stub|defaults?|dist|vault|keys|schema)$/.test(n)
/** Shows which variables there are, without the real values. */
export const isExample = (n: string): boolean => /^\.env\.(example|sample|template)$/.test(n)
const isProject = (dir: string) => MARKERS.some((m) => exists(join(dir, m))) || ls(dir).some((f) => f.isFile() && isEnvFile(f.name))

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
  const mine = home()
  const out: string[] = []
  let left = MAX_FOLDERS
  const look = (dir: string, depth: number, within: boolean): void => {
    const isHome = (dir === root ? realPath(dir) : dir) === mine
    const repo = !isHome && ownRepo(dir)
    const project = repo || (!isHome && !within && isProject(dir))
    if (project) out.push(dir)
    // What a scan of this project leaves out has to be found here.
    if (project) depth = Math.max(depth, PROJECT_DEPTH)
    if (!depth || (repo && dir === root)) return
    for (const e of ls(dir))
      if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name) && !(isHome && PERSONAL.has(e.name)) && left-- > 0) look(join(dir, e.name), isHome ? depth : depth - 1, within || project)
  }
  if (exists(root)) look(root, depth, false)
  return out
}

/**
 * Where the links in a project may lead: the project, the repository it is a part of, and when it is a worktree, the
 * repository that one belongs to. Both of those have to name each other, and the other repository has to have the
 * worktree among its own, because anybody can write a file called .git.
 */
function homeOf(dir: string): string[] {
  const me = realPath(dir)
  const roots = [me]
  const git = gitOf(me)
  const back = read(join(git.own, 'gitdir'))?.trim()
  if (git.own !== git.shared && back && exists(git.shared)) {
    const to = resolve(git.own, back)
    const shared = realPath(git.shared)
    if (exists(to) && realPath(to) === join(me, '.git') && dirname(realPath(git.own)) === join(shared, 'worktrees')) roots.push(dirname(shared))
  }
  if (!exists(join(me, '.git')))
    for (let at = dirname(me); dirname(at) !== at; at = dirname(at))
      if (exists(join(at, '.git'))) {
        // Some people keep their whole home folder in git.
        if (at !== home() && !within(at, home())) roots.push(at)
        break
      }
  return roots
}

/** Some projects link their .env to one that several folders share. Says where a link leads that is not that. */
function envLink(path: string, folders: string[]): string | undefined {
  const to = realPath(path)
  return stat(to)?.file && isEnvFile(basename(to)) && folders.some((f) => within(f, to)) ? undefined : to
}

function walk(dir: string, depth: number, folders: string[], visit: (path: string, name: string) => void, left: (path: string, to: string) => void): void {
  for (const e of ls(dir)) {
    const path = join(dir, e.name)
    if (e.isDirectory()) {
      if (depth > 0 && !e.name.startsWith('.') && !SKIP.has(e.name) && !ownRepo(path)) walk(path, depth - 1, folders, visit, left)
    } else if (e.isFile()) visit(path, e.name)
    else if (e.isSymbolicLink() && isEnvFile(e.name) && exists(path)) {
      const to = envLink(path, folders)
      if (to) left(path, to)
      else visit(path, e.name)
    }
  }
}

const HOST_FILES: [string, string][] = [
  ['vercel.json', 'vercel'], ['.vercel/project.json', 'vercel'], ['netlify.toml', 'netlify'], ['wrangler.toml', 'cloudflare'],
  ['wrangler.jsonc', 'cloudflare'], ['wrangler.json', 'cloudflare'], ['fly.toml', 'fly'], ['render.yaml', 'render'],
  ['railway.json', 'railway'], ['railway.toml', 'railway'], ['amplify.yml', 'aws-amplify'], ['amplify.jsonc', 'aws-amplify'], ['amplify/backend.ts', 'aws-amplify'], ['serverless.yml', 'aws'], ['cdk.json', 'aws'], ['samconfig.toml', 'aws'], ['azure.yaml', 'azure'], ['cloudbuild.yaml', 'google-cloud'], ['.gitlab-ci.yml', 'gitlab'], ['bitbucket-pipelines.yml', 'bitbucket'], ['.circleci/config.yml', 'circleci'], ['codecov.yml', 'codecov'], ['convex.json', 'convex'], ['appwrite.json', 'appwrite'], ['trigger.config.ts', 'trigger-dev'], ['sentry.properties', 'sentry'], ['shopify.app.toml', 'shopify'], ['infisical.json', 'infisical'], ['doppler.yaml', 'doppler'], ['supabase/config.toml', 'supabase'], ['eas.json', 'expo'], ['.do/app.yaml', 'digitalocean'], ['firebase.json', 'firebase'],
]
/** Where people and AI tools write down what a project works with. */
const SAYS = /^([^/]+\/)?([^/]+\.md|\.env\.(example|sample|template)|(docker-)?compose[\w.-]*\.ya?ml|Makefile|fly[\w.-]*\.toml)$/
const KEY_FILES: [RegExp, string][] = [
  [/\.(jks|keystore)$/i, 'Android signing key'], [/\.p8$/i, 'Apple API key'], [/\.(p12|pfx)$/i, 'Signing certificate'],
  [/\.mobileprovision$/i, 'Apple provisioning profile'], [/^google-services\.json$/, 'Firebase config (Android)'],
  [/^GoogleService-Info\.plist$/, 'Firebase config (iOS)'], [/service[-_]?account.*\.json$/i, 'Google service account'],
  [/^key(store)?\.properties$/, 'Android signing settings'],
]

export const keyFileFor = (name: string): string | undefined => KEY_FILES.find(([re]) => re.test(name))?.[1]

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

function setupGuide(dir: string, pkg: Record<string, unknown>, keys: Iterable<string>): string | undefined {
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
    const text = withoutKeys(lines.slice(heads[at]!.i + 1, end).join('\n'), keys).trim()
    if (text.length > 20) return text.slice(0, 6000)
  }
  const scripts = texts(pkg.scripts)
  const pm = packageManager(dir, pkg)
  const steps = [
    exists(join(dir, 'composer.json')) && 'composer install',
    exists(join(dir, 'package.json')) && `${pm} install`,
    (scripts.dev || scripts.start) && `${pm} run ${scripts.dev ? 'dev' : 'start'}`,
  ].filter(Boolean)
  return steps.length ? `\`\`\`\n${steps.join('\n')}\n\`\`\`` : undefined
}

/** Where git keeps its data about this folder, and what all worktrees share. */
function gitOf(dir: string): { own: string; shared: string } {
  const git = join(dir, '.git')
  // In a worktree or a submodule .git is a file that says where the real one is.
  const at = stat(git)?.file ? /^gitdir:[ \t]*(.+)$/m.exec(read(git) ?? '')?.[1]?.trim() : undefined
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

export function remoteOf(dir: string): string | undefined {
  let here = false
  for (const line of (read(join(gitOf(dir).shared, 'config')) ?? '').split('\n')) {
    if (/^[ \t]*\[/.test(line)) here = line.trim().startsWith('[remote "origin"]')
    const url = here && /^[ \t]*url[ \t]*=[ \t]*(\S+)/.exec(line)?.[1]
    if (url) return repoUrl(url)
  }
  return undefined
}

/** Reads one project folder. Nothing leaves this process until importScan saves it, encrypted. */
/** Only the .env files of a project, to compare a text with. */
export function envsOf(dir: string): { envs: { file: string; pairs: EnvPair[] }[]; example: Map<string, string> } {
  const envs: { file: string; pairs: EnvPair[] }[] = []
  const example = new Map<string, string>()
  const folders = homeOf(dir)
  inside(folders, () => walk(dir, PROJECT_DEPTH, folders, (path, name) => {
    if (isEnvFile(name)) envs.push({ file: relative(dir, path).split(sep).join('/'), pairs: parseDotenv(read(path) ?? '') })
    else if (isExample(name)) for (const p of parseDotenv(read(path) ?? '')) example.set(p.key, example.get(p.key) || p.value)
  }, () => {}))
  return { envs, example }
}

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
  /** Keys in files that should only show the names. */
  const written: Leak[] = []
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
      envs.push({ file, ...envName(file), pairs: parseDotenv(read(path) ?? ''), changed: stat(path)?.changed ?? 0 })
    } else if (isExample(name)) {
      const pairs = parseDotenv(read(path) ?? '')
      for (const p of pairs) example.set(p.key, example.get(p.key) || p.value)
      const what = exampleKeys(pairs)
      if (what.length) written.push({ where: 'code', file: rel(path), what })
    } else {
      const purpose = keyFileFor(name)
      if (purpose) files.push({ path: rel(path), purpose })
    }
  }, (path, to) => left.push({ file: rel(path), to }))
  envs.sort((a, b) => a.file.length - b.file.length || a.file.localeCompare(b.file))
  const used = new Set<string>()
  for (const e of envs) {
    if (used.has(e.name)) e.name = e.file
    used.add(e.name)
  }

  const keys = keyFinder(envs, example)
  let cut = false
  const needs: Needs = { ...findNeeds(dir, { seen, paths, example, pairs: envs.flatMap((e) => e.pairs), files, see: keys.see, cut: () => (cut = true) }), ai: findAi(dir) }
  keys.found.push(...written)
  const { leaks, unseen } = findLeaks(dir, { envs, files, keys, named: new Set(needs.ai?.exposed.map((x) => x.file)), isEnvFile })
  if (leaks.length) needs.leaks = leaks
  if (cut) unseen.push('code')
  const providers = new Set<string>()
  for (const k of [...envs.flatMap((e) => e.pairs.map((p) => p.key)), ...example.keys(), ...needs.keys.map((x) => x.key)]) {
    const p = providerForKey(k)
    if (p) providers.add(p.id)
  }
  for (const n of packages) {
    const p = providerForPackage(n.replace(/^(py|rb|go|rs|dart|ex|jvm):(github\.com\/)?/, ''))
    if (p) providers.add(p.id)
  }
  for (const x of needs.tags ?? []) providers.add(x.provider)
  for (const [f, id] of HOST_FILES) if (exists(join(dir, f))) providers.add(id)
  // One project can have several apps there, each with its own file, such as "fly.worker.toml".
  const flies = paths.filter((x) => /^([^/]+\/)?fly(\.[\w-]+)?\.toml$/.test(x)).slice(0, 20)
  if (flies.length) providers.add('fly')
  const hosted = [...new Set(flies.flatMap((x) => /^app\s*=\s*["']([a-z0-9-]{1,63})["']/m.exec(read(join(dir, x)) ?? '')?.[1] ?? []))]
  if (hosted.length) needs.hosted = hosted.map((id) => ({ provider: 'fly', id }))

  const domains = new Map<string, string | undefined>()
  for (const e of envs)
    for (const p of e.pairs) {
      const h = siteHost(p)
      if (!h) continue
      e.url ??= `https://${h}`
      if (!isLent(h)) domains.set(h.replace(/^www\./, ''), e.name)
    }
  const cname = (read(join(dir, 'CNAME')) ?? read(join(dir, 'public/CNAME')))?.trim()
  if (cname && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(cname)) {
    domains.set(cname.toLowerCase().replace(/^www\./, ''), undefined)
    providers.add('github-pages')
  }

  const wordpress = wordpressPart(dir, paths)
  const icon = findIcon(dir, paths)
  if (wordpress) packages.add(wordpress)

  const have = new Set(envs.flatMap((e) => e.pairs.map((p) => p.key)))
  const description = [pkg.description, composer.description].find((x): x is string => typeof x === 'string' && !!x && !/skeleton application/i.test(x))
  const mine = [...keys.mine.keys()]

  return {
    dir, name: basename(dir), description: (description && withoutKeys(description, mine)) || undefined, left, stack: findFrameworks(packages, (f) => exists(join(dir, f)) || near(seen.get(f)), paths.filter(near)), setup: setupGuide(dir, pkg, mine), envs,
    providers: [...providers], domains: [...domains].map(([name, env]) => ({ name, env })), files,
    icon: icon ? { path: icon, changed: stat(join(dir, icon))?.changed ?? 0 } : undefined,
    said: paths.filter((x) => SAYS.test(x)).sort((a, b) => a.length - b.length).slice(0, 30).map((file) => ({ file, text: (read(join(dir, file)) ?? '').slice(0, 40_000) })),
    missing: needs.keys.filter((k) => ![k.key, ...(k.or ?? [])].some((x) => have.has(x))).map((k) => k.key), needs, unseen,
  }
}
