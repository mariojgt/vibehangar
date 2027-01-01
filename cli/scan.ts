import { existsSync, readFileSync, readdirSync, statSync, type Dirent } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'
import { newId } from '../shared/crypto.ts'
import { parseDotenv, type EnvPair } from '../shared/dotenv.ts'
import type { App, EnvType } from '../shared/model.ts'
import { repoUrl } from '../shared/model.ts'
import { findApp, findEnvironment, linkProvider, setVariables, uniqueSlug } from '../shared/ops.ts'
import { PROVIDER, providerForKey, providerForPackage } from '../shared/providers.ts'
import type { Change, Vault } from '../shared/vault.ts'
import { readSmallFile } from './files.ts'

export interface ScanEnv {
  file: string
  name: string
  type: EnvType
  url?: string
  pairs: EnvPair[]
}
export interface Scan {
  dir: string
  name: string
  description?: string
  repo?: string
  stack: string[]
  setup?: string
  envs: ScanEnv[]
  providers: string[]
  domains: { name: string; env?: string }[]
  files: { path: string; purpose: string }[]
  /** Keys listed in a .env.example that no real .env file has. */
  missing: string[]
}

const SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', 'Pods', 'venv', '__pycache__', 'coverage', 'out'])
const MARKERS = ['.git', 'package.json', 'composer.json', 'Cargo.toml', 'pyproject.toml', 'requirements.txt', 'go.mod', 'pubspec.yaml', 'Gemfile', 'CMakeLists.txt', 'Dockerfile']

const ls = (dir: string): Dirent[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}
const read = (path: string): string | undefined => {
  try {
    return statSync(path).size < 2_000_000 ? readFileSync(path, 'utf8') : undefined
  } catch {
    return undefined
  }
}
const json = (path: string): Record<string, unknown> => {
  try {
    return JSON.parse(read(path) ?? '{}') as Record<string, unknown>
  } catch {
    return {}
  }
}
const isEnvFile = (n: string) => /^\.env(\.[\w.-]+)?$/.test(n) && !/\.(example|sample|template|dist|vault|keys|schema)$/.test(n)
const isProject = (dir: string) => MARKERS.some((m) => existsSync(join(dir, m))) || ls(dir).some((f) => f.isFile() && isEnvFile(f.name))

/** The folder itself when it is a project, otherwise the projects up to two levels inside it. */
export function findProjects(root: string, depth = 2): string[] {
  if (isProject(root)) return [root]
  if (depth === 0) return []
  return ls(root)
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name))
    .flatMap((e) => findProjects(join(root, e.name), depth - 1))
}

function walk(dir: string, depth: number, visit: (path: string, name: string) => void): void {
  for (const e of ls(dir)) {
    if (e.isDirectory()) {
      if (depth > 0 && !e.name.startsWith('.') && !SKIP.has(e.name)) walk(join(dir, e.name), depth - 1, visit)
    } else if (e.isFile()) visit(join(dir, e.name), e.name)
  }
}

const STACK: [RegExp, string][] = [
  [/^next$/, 'Next.js'], [/^nuxt$/, 'Nuxt'], [/^astro$/, 'Astro'], [/^svelte$/, 'Svelte'], [/^vue$/, 'Vue'], [/^expo$/, 'Expo'],
  [/^react-native$/, 'React Native'], [/^react$/, 'React'], [/^@tauri-apps\/api$/, 'Tauri'], [/^electron$/, 'Electron'],
  [/^tailwindcss$/, 'Tailwind'], [/^typescript$/, 'TypeScript'], [/^laravel\/framework$/, 'Laravel'],
  [/^inertiajs\/inertia-laravel$/, 'Inertia'], [/^filament\/filament$/, 'Filament'], [/^livewire\/livewire$/, 'Livewire'],
]
const STACK_FILES: [string, string][] = [
  ['Cargo.toml', 'Rust'], ['go.mod', 'Go'], ['pyproject.toml', 'Python'], ['requirements.txt', 'Python'], ['pubspec.yaml', 'Flutter'],
  ['Gemfile', 'Ruby'], ['CMakeLists.txt', 'C/C++'], ['src-tauri', 'Tauri'], ['Dockerfile', 'Docker'],
]
const HOST_FILES: [string, string][] = [
  ['vercel.json', 'vercel'], ['.vercel/project.json', 'vercel'], ['netlify.toml', 'netlify'], ['wrangler.toml', 'cloudflare'],
  ['wrangler.jsonc', 'cloudflare'], ['wrangler.json', 'cloudflare'], ['fly.toml', 'fly'], ['render.yaml', 'render'],
  ['railway.json', 'railway'], ['supabase/config.toml', 'supabase'], ['eas.json', 'expo'], ['.do/app.yaml', 'digitalocean'], ['firebase.json', 'firebase'],
]
const KEY_FILES: [RegExp, string][] = [
  [/\.(jks|keystore)$/i, 'Android signing key'], [/\.p8$/i, 'Apple API key'], [/\.(p12|pfx)$/i, 'Signing certificate'],
  [/\.mobileprovision$/i, 'Apple provisioning profile'], [/^google-services\.json$/, 'Firebase config (Android)'],
  [/^GoogleService-Info\.plist$/, 'Firebase config (iOS)'], [/service[-_]?account.*\.json$/i, 'Google service account'],
  [/^key(store)?\.properties$/, 'Android signing settings'],
]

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
  const scripts = (pkg.scripts ?? {}) as Record<string, string>
  const pm = existsSync(join(dir, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(dir, 'bun.lock')) || existsSync(join(dir, 'bun.lockb')) ? 'bun' : existsSync(join(dir, 'yarn.lock')) ? 'yarn' : 'npm'
  const steps = [
    existsSync(join(dir, 'composer.json')) && 'composer install',
    existsSync(join(dir, 'package.json')) && `${pm} install`,
    (scripts.dev || scripts.start) && `${pm} run ${scripts.dev ? 'dev' : 'start'}`,
  ].filter(Boolean)
  return steps.length ? `\`\`\`\n${steps.join('\n')}\n\`\`\`` : undefined
}

/** Reads one project folder. Nothing leaves this process until importScan saves it, encrypted. */
export function scanProject(dir: string): Scan {
  const pkg = json(join(dir, 'package.json'))
  const composer = json(join(dir, 'composer.json'))
  const packages = new Set<string>()
  const files: Scan['files'] = []
  const envs: ScanEnv[] = []
  const example = new Set<string>()
  const rel = (p: string) => relative(dir, p).split(sep).join('/')

  walk(dir, 4, (path, name) => {
    if (name === 'package.json' || name === 'composer.json') {
      const j = json(path)
      for (const f of ['dependencies', 'devDependencies', 'require']) for (const k of Object.keys((j[f] as object | undefined) ?? {})) packages.add(k)
    } else if (isEnvFile(name)) {
      const file = rel(path)
      envs.push({ file, ...envName(file), pairs: parseDotenv(read(path) ?? '') })
    } else if (/^\.env\.(example|sample|template)$/.test(name)) for (const p of parseDotenv(read(path) ?? '')) example.add(p.key)
    else {
      const kind = KEY_FILES.find(([re]) => re.test(name))
      if (kind) files.push({ path: rel(path), purpose: kind[1] })
    }
  })
  envs.sort((a, b) => a.file.length - b.file.length || a.file.localeCompare(b.file))
  const used = new Set<string>()
  for (const e of envs) {
    if (used.has(e.name)) e.name = e.file
    used.add(e.name)
  }

  const providers = new Set<string>()
  for (const k of [...envs.flatMap((e) => e.pairs.map((p) => p.key)), ...example]) {
    const p = providerForKey(k)
    if (p) providers.add(p.id)
  }
  for (const n of packages) {
    const p = providerForPackage(n)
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

  const remote = /\[remote "origin"\][^[]*?\n\s*url\s*=\s*(\S+)/.exec(read(join(dir, '.git/config')) ?? '')?.[1]
  const stack = new Set<string>()
  for (const [re, label] of STACK) if ([...packages].some((n) => re.test(n))) stack.add(label)
  for (const [f, label] of STACK_FILES) if (existsSync(join(dir, f))) stack.add(label)
  const have = new Set(envs.flatMap((e) => e.pairs.map((p) => p.key)))
  const description = [pkg.description, composer.description].find((x): x is string => typeof x === 'string' && !!x && !/skeleton application/i.test(x))

  return {
    dir, name: basename(dir), description, repo: remote ? repoUrl(remote) : undefined, stack: [...stack], setup: setupGuide(dir, pkg), envs,
    providers: [...providers], domains: [...domains].map(([name, env]) => ({ name, env })), files,
    missing: envs.length ? [...example].filter((k) => !have.has(k)) : [],
  }
}

/** Saves a scan. Safe to run again: it updates what it created and never clears what you typed in. */
export async function importScan(vault: Vault, s: Scan, opts: { files?: boolean } = {}): Promise<string[]> {
  const log: string[] = []
  const d = vault.data
  const existing = d.apps.find((a) => a.localPath === s.dir) ?? (s.repo ? d.apps.find((a) => a.repos?.some((r) => r.url === s.repo)) : undefined) ?? findApp(d, s.name)
  const secrets = vault.scopes.secrets !== 'none'
  const appId = existing?.id ?? newId()
  const changes: Change[] = []
  const app: App = existing
    ? {
        ...existing, localPath: s.dir, description: existing.description || s.description, setup: existing.setup || s.setup,
        stack: existing.stack?.length ? existing.stack : s.stack, repos: existing.repos?.length || !s.repo ? existing.repos : [{ url: s.repo }],
      }
    : {
        kind: 'app', name: s.name, slug: uniqueSlug(d, s.name), status: s.envs.some((e) => e.type === 'production') || s.domains.length ? 'live' : 'building',
        description: s.description, stack: s.stack, repos: s.repo ? [{ url: s.repo }] : [], localPath: s.dir, setup: s.setup,
      }
  changes.push({ id: appId, put: app })
  const pending = new Map<string, string>()
  for (const p of s.providers) linkProvider(d, appId, p, pending, newId, changes)

  const envIds = new Map<string, string>()
  for (const e of s.envs) {
    const cur = d.environments.find((x) => x.appId === appId && x.envFile === e.file) ?? findEnvironment(d, appId, e.name)
    const id = cur?.id ?? newId()
    envIds.set(e.name, id)
    if (!cur) changes.push({ id, put: { kind: 'environment', appId, name: e.name, type: e.type, envFile: e.file, url: e.url } })
  }
  for (const x of s.domains) {
    const cur = d.domains.find((y) => y.name === x.name)
    if (!cur) changes.push({ put: { kind: 'domain', name: x.name, appIds: [appId], environmentId: x.env ? envIds.get(x.env) : undefined } })
    else if (!cur.appIds.includes(appId)) changes.push({ id: cur.id, put: { ...cur, appIds: [...cur.appIds, appId] } })
  }
  await vault.commit(changes)
  log.push(existing ? 'Updated the app' : 'Added the app')
  if (s.providers.length) log.push(`Linked ${s.providers.map((p) => PROVIDER.get(p)!.name).join(', ')}`)

  if (!secrets && s.envs.length) log.push('Skipped .env values: this token has no secrets access')
  if (secrets) {
    for (const e of s.envs) {
      const r = await setVariables(vault, vault.get(envIds.get(e.name)!)!, e.pairs, { newId })
      log.push(`${e.file}: ${r.added.length} added, ${r.changed.length} changed, ${r.unchanged.length} the same`)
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
