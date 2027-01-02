import type { EnvPair } from '../shared/dotenv.ts'
import type { Needs, Phones } from '../shared/model.ts'
import { tagFinder } from './tags.ts'
import { looksSensitive, providerForKey } from '../shared/providers.ts'
import { dirname, exists, extname, home, isFolder, join, list, realPath, relative, sep, stat, textOf, within, type Entry } from './disk.ts'

export const SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', 'Pods', 'venv', '__pycache__', 'coverage', 'out'])
export const TESTS = /^(tests?|__tests__|e2e|specs?|fixtures|examples?|docs?|storage|backups?|archived?|artifacts)$/i
const CODE = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.vue', '.svelte', '.astro', '.php', '.py', '.rs', '.go', '.rb', '.prisma'])
const MAX_FILES = 12000

let fence: string[] | undefined
/** While `read` runs, links that lead out of these folders are as good as not there. A project from somebody else could point them at anything. */
export function inside<T>(folders: string[], read: () => T): T {
  const before = fence
  fence = folders
  try {
    return read()
  } finally {
    fence = before
  }
}
const isInside = (path: string, folders = fence): boolean => {
  if (!folders) return true
  const to = realPath(path)
  return folders.some((f) => to === f || within(f, to))
}

export const ls = (dir: string): Entry[] => {
  try {
    if (!isInside(dir)) return []
    return list(dir)
  } catch {
    return []
  }
}
export const read = (path: string, max = 2_000_000): string | undefined => {
  try {
    return isInside(path) ? textOf(path, max) : undefined
  } catch {
    return undefined
  }
}
/** A folder with a repository of its own is a project of its own, also when it lies inside another one. A submodule has a file there, and belongs to the project. */
export const ownRepo = (dir: string): boolean => isFolder(join(dir, '.git'))
export const json = (path: string): Record<string, unknown> => {
  try {
    const j: unknown = JSON.parse(read(path) ?? '{}')
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** The fields that are text. A project file may hold anything, and only its text is of use here. */
export const texts = (x: unknown): Record<string, string> => (x && typeof x === 'object' ? (Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v === 'string')) as Record<string, string>) : {})

// ---- variables the code reads

/** Set by the system, the framework or the host, so nobody has to provide them. */
const GIVEN = new RegExp(`^(${[
  'NODE_ENV', 'PATH', 'HOME', 'HOST', 'HOSTNAME', 'PORT', 'CI', 'PWD', 'SHELL', 'USER', 'USERNAME', 'LOGNAME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_\\w+', 'TERM\\w*', 'COLORTERM', 'NO_COLOR', 'FORCE_COLOR',
  'DEBUG', 'EDITOR', 'VISUAL', 'PAGER', 'DISPLAY', 'WAYLAND_DISPLAY', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES\\w*', 'USERPROFILE', 'COMSPEC', 'SYSTEMROOT', 'WINDIR', 'XDG_\\w+', 'SSH_\\w+', 'ANDROID_(HOME|SDK_ROOT|NDK\\w*)', 'JAVA_HOME',
  '(HTTPS?|NO|ALL)_PROXY', 'NODE_\\w+', 'NPM_CONFIG_\\w+', 'INIT_CWD', 'DEV', 'PROD', 'MODE', 'SSR', 'BASE_URL', 'NEXT_RUNTIME', 'NEXT_PHASE', 'ANALYZE', 'EXPO_OS', 'JEST_WORKER_ID', 'VITEST\\w*', 'PLAYWRIGHT_\\w+', 'HEADED',
  'VERCEL', 'VERCEL_(ENV|URL|REGION|BRANCH_URL|TARGET_ENV|DEPLOYMENT_ID|PROJECT_PRODUCTION_URL|GIT_\\w+|OIDC_TOKEN)', '(NEXT_PUBLIC|VITE)_VERCEL_\\w+', 'NETLIFY', 'CONTEXT', 'DEPLOY_(PRIME_)?URL', 'CF_PAGES\\w*', 'RAILWAY_\\w+', 'RENDER(_\\w+)?', 'FLY_(APP_NAME|REGION|ALLOC_ID|MACHINE_ID)',
  'GITHUB_(ACTIONS?|SHA|REF\\w*|REPOSITORY\\w*|RUN_\\w+|WORKSPACE|OUTPUT|ENV|STEP_SUMMARY|EVENT\\w*|ACTOR|JOB|WORKFLOW|SERVER_URL|API_URL|HEAD_REF|BASE_REF)',
  'TAURI_(?!SIGNING)\\w+', 'CARGO\\w*', 'RUST\\w*', 'OUT_DIR', 'TARGET', 'PROFILE', 'OPT_LEVEL', 'NUM_JOBS', 'PYTHON\\w*', 'VIRTUAL_ENV', 'GOPATH', 'GOOS', 'GOARCH',
].join('|')})$`)
/** Switches rather than credentials, whatever else the name contains. */
const SWITCH = /(?:(?:^|_)(?:HAS|IS|SHOW|KEEP|SKIP|USE|ENABLE|DISABLE|ALLOW|AUTOMATIC)_)|(?:_(?:ENABLED|DISABLED)$)/
/** Supabase gives these to every edge function. */
const SUPABASE_GIVEN = /^SUPABASE_(URL|ANON_KEY|SERVICE_ROLE_KEY|DB_URL|PUBLISHABLE_KEYS?|SECRET_KEYS?|JWKS)$/
/** In every new Laravel project, and only needed once you switch the feature on. */
const LARAVEL_EXTRAS = /^(AWS_|REDIS_|MEMCACHED_|MAIL_(USERNAME|PASSWORD|SCHEME)|DB_(USERNAME|PASSWORD|HOST|PORT|DATABASE)|POSTMARK_|RESEND_|SLACK_|PAPERTRAIL_|LOG_|SQS_|DYNAMODB_|BEANSTALKD_|PUSHER_|ABLY_|APP_PREVIOUS_KEYS)/

interface Use {
  from: string
  /** The code has something to fall back on, so it runs without this variable. */
  fallback: boolean
  or: Set<string>
}
const JS = String.raw`(?:process\.env|import\.meta\.env)`
const JS_USE = new RegExp(String.raw`${JS}(?:\?\.|\.)([A-Z][A-Z0-9_]+)\b|${JS}\[\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\]|\bDeno\.env\.get\(\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\)`, 'g')
const JS_OR = new RegExp(String.raw`^\s*!?\s*(?:\|\||\?\?)\s*${JS}\.([A-Z][A-Z0-9_]+)`)
const JS_FALLBACK = /^\s*(?:\|\||\?\?)\s*(?=\S)(?!(?:''|""|``|undefined|null|throw)(?![\w$]))/
/** Small helpers many projects write, such as env('STRIPE_SECRET_KEY'). */
const JS_HELPER = /(?<![\w.])(?:env|getEnv|needEnv|readEnv|mustEnv|requireEnv|requiredEnv)\(\s*['"]([A-Z][A-Z0-9_]+)['"]\s*(,\s*(?=\S)(?!null|undefined|''|"")|,|\))/g
/** Functions that take the name, and maybe a default after a comma. */
const CALLS = /(?<![\w>:.])(?:env|os\.environ\.get|os\.getenv|os\.Getenv|ENV\.fetch)\(\s*['"]([A-Z][A-Z0-9_]+)['"]\s*(,\s*(?=\S)(?!null|None|''|"")|,|\))/g
const INDEX = /(?:os\.environ|\bENV)\[\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\]/g
const RUST = /\benv::var(?:_os)?\(\s*"([A-Z][A-Z0-9_]+)"\s*\)(\s*\.(?:unwrap_or|ok|is_ok|is_err|map_or)\w*)?/g

function collect(text: string, file: string, uses: Map<string, Use>): void {
  const add = (key: string, fallback: boolean, or?: string) => {
    if (GIVEN.test(key) || (SUPABASE_GIVEN.test(key) && /(^|\/)supabase\/functions\//.test(file))) return
    const u = uses.get(key)
    if (!u) return void uses.set(key, { from: file, fallback, or: new Set(or ? [or] : []) })
    u.fallback &&= fallback
    if (or) u.or.add(or)
  }
  const ext = extname(file)
  if (ext === '.rs') {
    for (const m of text.matchAll(RUST)) add(m[1]!, !!m[2])
    return
  }
  if (/^\.(php|py|go|rb|prisma)$/.test(ext)) {
    for (const m of text.matchAll(CALLS)) add(m[1]!, m[2]!.length > 1)
    for (const m of text.matchAll(INDEX)) add(m[1]!, false)
    return
  }
  for (const m of text.matchAll(JS_USE)) {
    const key = m[1] ?? m[2] ?? m[3]!
    const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 120)
    if (/^\s*=(?![=>])/.test(rest)) continue // The code sets it.
    const or = JS_OR.exec(rest)?.[1]
    add(key, !or && JS_FALLBACK.test(rest), or)
  }
  for (const m of text.matchAll(JS_HELPER)) add(m[1]!, m[2]!.length > 1)
  for (const m of text.matchAll(/\{([^{}]{1,2000})\}\s*=\s*process\.env\b/g))
    for (const part of m[1]!.split(',')) {
      const k = /^\s*([A-Z][A-Z0-9_]+)\s*(?::\s*\w+\s*)?(=)?/.exec(part)
      if (k) add(k[1]!, !!k[2])
    }
}

/** Other text in which somebody may have written a key. */
const TEXT = new Set(['.json', '.yml', '.yaml', '.toml', '.xml', '.plist', '.html', '.htm', '.md', '.mdx', '.txt', '.sh', '.gradle', '.kts', '.properties', '.ini', '.conf', '.cfg', '.tf', '.tfvars', '.ipynb', '.dart', '.swift', '.kt', '.java', '.cs', '.cpp', '.h', '.lua', '.ex', '.exs', '.sql', '.http', '.ejs', '.hbs', '.njk', '.liquid', '.twig', '.erb', '.pug', '.cshtml', '.razor', '.heex', '.gohtml', '.tmpl'])
const TEXT_NAMES = /^(\.npmrc|\.netrc|\.pypirc|Dockerfile[\w.-]*|Procfile|Makefile)$/
/** How much of that is read, so that a project with very much data does not take long. */
const MAX_TEXT = 40_000_000
/** The same for code. In a page all of it is in memory. */
const MAX_CODE = 100_000_000

/** Calls `see` with every text on the way, and `cut` when there are more than it reads. */
function usesIn(dir: string, see?: (file: string, text: string) => void, cut?: () => void): Map<string, Use> {
  const uses = new Map<string, Use>()
  let left = MAX_FILES
  const more = { text: MAX_TEXT, code: MAX_CODE }
  const visit = (at: string, depth: number) => {
    for (const e of ls(at)) {
      if (e.isDirectory()) {
        if (depth && (!e.name.startsWith('.') || e.name === '.github') && !SKIP.has(e.name) && !TESTS.test(e.name) && !ownRepo(join(at, e.name))) visit(join(at, e.name), depth - 1)
      } else if (e.isFile() && !/\.(test|spec|min|d)\.\w+$|lock\.\w+$/.test(e.name)) {
        const code = CODE.has(extname(e.name))
        if (!code && !(see && (TEXT.has(extname(e.name)) || TEXT_NAMES.test(e.name)))) continue
        if (code && left-- <= 0) {
          cut?.()
          continue
        }
        const path = join(at, e.name)
        const size = stat(path)?.size
        if (size === undefined || size > 400_000) continue
        if ((more[code ? 'code' : 'text'] -= size) < 0) {
          cut?.()
          continue
        }
        const text = read(path)
        if (text) see?.(relative(dir, path).split(sep).join('/'), text)
        if (!code) continue
        // Lines that are only a comment often show example names.
        if (text && /env/i.test(text)) collect(text.replace(/^[ \t]*(\/\/|\*|\/\*).*$/gm, ''), relative(dir, path).split(sep).join('/'), uses)
      }
    }
  }
  visit(dir, 8)
  return uses
}

// ---- tools, databases, commands

const IMAGES: [RegExp, string][] = [
  [/postg(res|is)|pgvector|timescale/, 'PostgreSQL'], [/mariadb/, 'MariaDB'], [/mysql/, 'MySQL'], [/redis|valkey/, 'Redis'], [/mongo/, 'MongoDB'], [/minio/, 'MinIO'], [/meilisearch/, 'Meilisearch'], [/typesense/, 'Typesense'],
  [/mailpit|mailhog/, 'Mailpit'], [/rabbitmq/, 'RabbitMQ'], [/elasticsearch/, 'Elasticsearch'], [/opensearch/, 'OpenSearch'], [/clickhouse/, 'ClickHouse'],
]
const SCHEMES: Record<string, string> = { postgres: 'PostgreSQL', postgresql: 'PostgreSQL', pgsql: 'PostgreSQL', mysql: 'MySQL', mariadb: 'MariaDB', mongodb: 'MongoDB', redis: 'Redis' }

function localServices(dir: string, seen: Map<string, string>, pairs: EnvPair[]): Needs['local'] {
  const out = new Map<string, Needs['local'][number]>()
  for (const f of ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml']) {
    const at = seen.get(f)
    for (const m of (at ? read(join(dir, at)) ?? '' : '').matchAll(/^[ \t]*image:[ \t]*["']?([\w./-]+)(?::([\w.-]+))?/gm)) {
      const name = IMAGES.find(([re]) => re.test(m[1]!))?.[1]
      if (name && !out.has(name)) out.set(name, { name, version: /^v?\d[\d.]*/.exec(m[2] ?? '')?.[0], from: at! })
    }
  }
  for (const p of pairs) {
    const local = /^(\w+?)(?:\+\w+)?:\/\/(?:[^@/]*@)?(?:localhost|127\.0\.0\.1|\[::1\])/.exec(p.value)?.[1]
    const name = SCHEMES[p.key === 'DB_CONNECTION' ? p.value : (local ?? '')]
    if (name && !out.has(name)) out.set(name, { name, from: p.key })
  }
  return [...out.values()]
}

/** The version in a file that holds nothing else, such as .nvmrc. Anything that is not clearly a version is not repeated. */
const versionIn = (text?: string) => /^\s*(?:v|ruby-)?(\d{1,4}(?:\.[\dx*]{1,6}){0,3}(?:-[\w.]{1,12})?|lts\/[\w*-]{1,12}|node|latest|stable|pypy[\d.-]{1,12}|jruby-[\d.]{1,12})\s*(?:\n|$)/.exec(text ?? '')?.[1]

const first = (re: RegExp, text?: string) => re.exec(text ?? '')?.[1]?.trim()

export const packageManager = (dir: string, pkg: Record<string, unknown>): string => {
  const named = first(/^(npm|pnpm|yarn|bun)@/, String(pkg.packageManager ?? ''))
  return named ?? (exists(join(dir, 'pnpm-lock.yaml')) ? 'pnpm' : exists(join(dir, 'bun.lock')) || exists(join(dir, 'bun.lockb')) ? 'bun' : exists(join(dir, 'yarn.lock')) ? 'yarn' : 'npm')
}

/** Android and iPhone apps: native projects, Expo, Flutter, Capacitor, Tauri and web apps packed with Bubblewrap. */
function findPhones(dir: string, paths: string[]): Phones {
  const open = (re: RegExp) => {
    const path = paths.filter((p) => re.test(p)).sort((a, b) => a.length - b.length)[0]
    return path ? { path, text: read(join(dir, path)) ?? '' } : undefined
  }
  const config = open(/(^|\/)(app\.json|app\.config\.[cm]?[jt]s)$/)
  const expo = config && /expo|bundleIdentifier/.test(config.text) ? config.text : ''
  const shared = open(/(^|\/)capacitor\.config\.(json|[cm]?[jt]s)$/)
  const appId = first(/["']?appId["']?\s*:\s*["']([\w.-]+)["']/, shared?.text) ?? first(/"identifier"\s*:\s*"([\w.-]+)"/, open(/(^|\/)tauri\.conf\.json$/)?.text)
  const pub = /^version:\s*([\d.]+)(?:\+(\d+))?/m.exec(open(/(^|\/)pubspec\.yaml$/)?.text ?? '')
  const version = first(/["']?\bversion["']?\s*:\s*["']([\d.]+)["']/, expo) ?? pub?.[1]
  const out: Phones = {}

  const gradle = open(/(^|\/)app\/build\.gradle(\.kts)?$/)
  const twa = open(/(^|\/)twa-manifest\.json$/)
  const expoAndroid = first(/["']?\bpackage["']?\s*:\s*["']([\w.]+)["']/, expo)
  if (gradle || twa || expoAndroid) {
    // The signing settings usually sit in a properties file next to the build. Only the path of the key is taken from it.
    const props = gradle && [...gradle.text.matchAll(/["']([\w./-]{1,300}\.properties)["']/gi)].filter((m) => /key/i.test(m[1]!)).flatMap((m) => [join(dir, dirname(gradle.path), m[1]!), join(dir, dirname(gradle.path), '..', m[1]!), join(home(), m[1]!)]).map((x) => read(x)).find(Boolean)
    out.android = {
      id: expoAndroid ?? first(/applicationId\s{0,20}=?\s{0,20}["']([\w.]+)["']/, gradle?.text) ?? first(/"packageId"\s*:\s*"([\w.]+)"/, twa?.text) ?? appId,
      version: version ?? first(/versionName\s{0,20}=?\s{0,20}["']([\w.-]+)["']/, gradle?.text) ?? first(/"appVersionName"\s*:\s*"([\w.-]+)"/, twa?.text),
      build: first(/["']?versionCode["']?\s*:\s*(\d+)/, expo) ?? first(/versionCode\s{0,20}=?\s{0,20}(\d+)/, gradle?.text) ?? pub?.[2] ?? first(/"appVersionCode"\s*:\s*(\d+)/, twa?.text),
      keystore: first(/^[ \t]*storeFile[ \t]*=[ \t]*(.+)$/m, props) ?? first(/storeFile\s{0,20}=?\s{0,20}file\(\s*["']([^"']+)["']/, gradle?.text),
    }
  }
  const xcode = open(/\.xcodeproj\/project\.pbxproj$/)
  const expoIos = first(/["']?bundleIdentifier["']?\s*:\s*["']([\w.-]+)["']/, expo)
  const iphone = xcode && /IPHONEOS_DEPLOYMENT_TARGET|iphoneos/.test(xcode.text) ? xcode.text : undefined
  if (iphone || expoIos) {
    const ids = [...(iphone ?? '').matchAll(/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?([\w.-]+)"?;/g)].map((m) => m[1]!).filter((x) => !/tests?$/i.test(x))
    out.ios = {
      id: expoIos ?? ids.sort((a, b) => a.length - b.length)[0] ?? appId, version: version ?? first(/MARKETING_VERSION\s*=\s*"?([\d.]+)/, iphone),
      build: first(/["']?buildNumber["']?\s*:\s*["'](\d+)["']/, expo) ?? first(/CURRENT_PROJECT_VERSION\s*=\s*"?(\d+)/, iphone) ?? pub?.[2],
    }
  }
  return out
}

/** `seen` maps the file names a scan came across to the shallowest place each was found. */
export function findNeeds(dir: string, o: { seen: Map<string, string>; paths: string[]; example: Map<string, string>; pairs: EnvPair[]; files: Needs['files']; see?: (file: string, text: string) => void; cut?: () => void }): Needs {
  const { seen } = o
  const text = (name: string) => (seen.has(name) ? read(join(dir, seen.get(name)!)) : undefined)
  const pkgAt = seen.get('package.json')
  const pkgDir = pkgAt ? join(dir, pkgAt, '..') : dir
  const pkg = pkgAt ? json(join(dir, pkgAt)) : {}
  const composer = seen.has('composer.json') ? json(join(dir, seen.get('composer.json')!)) : {}
  const phones = findPhones(dir, o.paths)
  const under = (folder: string, name: string) => new RegExp(`(^|/)${folder}/`).test(seen.get(name) ?? '')

  const tools: Needs['tools'] = []
  const tool = (id: string, name: string, from: string | undefined, version?: string) => void (from && !tools.some((t) => t.id === id) && tools.push({ id, name, version: version || undefined, from }))
  const pin = ['.nvmrc', '.node-version'].find((f) => seen.has(f))
  tool('node', 'Node.js', pkgAt && (pin ?? pkgAt), pin ? versionIn(text(pin)) : texts(pkg.engines).node)
  const pm = packageManager(pkgDir, pkg)
  if (pkgAt && pm !== 'npm') tool(pm, pm === 'yarn' ? 'Yarn' : pm === 'bun' ? 'Bun' : 'pnpm', pkgAt, (/@(\d[\d.]*)/.exec(String(pkg.packageManager ?? ''))?.[1] ?? '').replace(/^(?=.)/, '>='))
  tool('php', 'PHP', seen.get('composer.json'), texts(composer.require).php)
  tool('composer', 'Composer', seen.get('composer.json'))
  tool('rust', 'Rust', seen.get('Cargo.toml'), first(/channel\s*=\s*"([\d.]+)"/, text('rust-toolchain.toml')) ?? first(/^rust-version\s*=\s*"([\d.]+)"/m, text('Cargo.toml')))
  tool('go', 'Go', seen.get('go.mod'), first(/^go\s+([\d.]+)/m, text('go.mod')))
  const py = ['pyproject.toml', 'requirements.txt'].find((f) => seen.has(f))
  tool('python', 'Python', py && seen.get(py), versionIn(text('.python-version')) ?? first(/requires-python\s*=\s*["']([^"']+)/, text('pyproject.toml')))
  tool('flutter', 'Flutter', seen.get('pubspec.yaml'))
  tool('ruby', 'Ruby', seen.get('Gemfile'), versionIn(text('.ruby-version')))
  tool('cmake', 'CMake', seen.get('CMakeLists.txt'), first(/cmake_minimum_required\s*\(\s*VERSION\s+([\d.]+)/i, text('CMakeLists.txt')))
  tool('docker', 'Docker', ['Dockerfile', 'compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'].map((f) => seen.get(f)).find(Boolean))
  if (under('supabase', 'config.toml')) tool('supabase', 'Supabase CLI', seen.get('config.toml'))
  tool('eas', 'EAS CLI', seen.get('eas.json'))

  const at = (re: RegExp) => o.paths.find((p) => re.test(p))
  if (phones.ios) tool('xcode', 'Xcode', at(/\.pbxproj$/) ?? seen.get('app.json') ?? 'ios')
  if (phones.android) tool('android', 'Android SDK', at(/(^|\/)app\/build\.gradle(\.kts)?$/) ?? seen.get('app.json') ?? 'android')

  const laravel = !!texts(composer.require)['laravel/framework']
  const set = new Set(o.pairs.map((p) => p.key))
  const tags = tagFinder()
  const uses = usesIn(dir, (file, x) => (o.see?.(file, x), tags.see(file, x)), o.cut)
  tags.env(o.pairs)
  const keys = new Map<string, Needs['keys'][number]>()
  const optional = new Set<string>()
  for (const [key, sample] of o.example) {
    if (GIVEN.test(key)) continue
    const extra = (sample && !looksSensitive(key) && !providerForKey(key)) || (laravel && LARAVEL_EXTRAS.test(key))
    if (extra) optional.add(key)
    else keys.set(key, { key, from: uses.get(key)?.from ?? '.env.example' })
  }
  for (const [key, u] of uses) {
    if (keys.has(key) || optional.has(key)) continue
    // Laravel lists every setting it knows in config/, so only the example file tells what the app needs.
    const needed = !u.fallback && !SWITCH.test(key) && (looksSensitive(key) || !!providerForKey(key)) && !(laravel && u.from.startsWith('config/') && !set.has(key))
    if (needed) keys.set(key, { key, from: u.from })
    else optional.add(key)
  }
  for (const [key, u] of uses) {
    const k = keys.get(key)
    const or = [...u.or].filter((x) => x !== key && !GIVEN.test(x))
    if (!k || !or.length) continue
    k.or = or
    for (const x of or) if (!o.example.has(x)) (keys.delete(x), optional.delete(x))
  }

  const scripts = texts(pkg.scripts)
  const run = (s: string) => (pm === 'npm' && s !== 'start' && s !== 'test' ? `npm run ${s}` : `${pm}${pm === 'bun' ? ' run' : ''} ${s}`)
  const commands: Needs['commands'] = []
  const command = (name: string, line: string | false | undefined) => void (line && !commands.some((c) => c.name === name) && commands.push({ name, run: line }))
  command('Install', [seen.get('composer.json') === 'composer.json' && 'composer install', pkgAt && `${pm} install`, seen.get('requirements.txt') === 'requirements.txt' && 'pip install -r requirements.txt'].filter(Boolean).join(' && '))
  command('Database', laravel ? 'php artisan migrate' : ['db:push', 'db:migrate', 'migrate'].filter((s) => scripts[s]).map(run)[0])
  command('Start', (composer.scripts as Record<string, unknown> | undefined)?.dev ? 'composer run dev' : ['dev', 'start'].filter((s) => scripts[s]).map(run)[0] ?? (seen.get('Cargo.toml') === 'Cargo.toml' && 'cargo run'))
  command('Test', scripts.test && !/no test specified/.test(scripts.test) ? run('test') : laravel ? 'php artisan test' : seen.get('Cargo.toml') === 'Cargo.toml' && 'cargo test')
  command('Build', scripts.build && run('build'))
  command('Deploy', scripts.deploy && run('deploy'))

  return {
    at: Date.now(), tools, local: localServices(dir, seen, o.pairs), keys: [...keys.values()].sort((a, b) => a.key.localeCompare(b.key)),
    optional: [...optional].sort().slice(0, 80), commands, files: o.files, phones, ...(tags.found().length && { tags: tags.found() }),
  }
}
