import { parseDotenv, repeated, type EnvPair } from './dotenv.ts'
import { keysIn } from './leaks.ts'
import type { EnvType } from './model.ts'

/**
 * Names and values from wherever they were kept until now: a .env file, JSON, YAML, a list from a host, commands for a
 * terminal, or a table. In everything but a .env file only names in capitals count, because the rest of such a text has
 * names and values too that are no variables.
 */
export interface Pasted {
  /** Empty when `parts` is there, because somebody has to choose first. */
  pairs: EnvPair[]
  /** What it was read as, unless it is a .env file. */
  as?: string
  /** For a key without a name: what kind it is. The name in `pairs` is a suggestion. */
  kind?: string
  /** The text has values for more than one environment or service. Each part is complete. */
  parts?: Part[]
  /** Names that came more than once with different values. The last one counts. */
  twice?: string[]
}
export interface Part {
  name: string
  pairs: EnvPair[]
}

const NAME = /^[A-Z][A-Z0-9_]{1,199}$/
/** `where` is the part of the text that the value belongs to, such as "production". */
type Add = (key: string, value: unknown, where?: string) => void

/** Words around variables that say nothing about which ones they are. */
const PLAIN = new Set(['vars', 'variables', 'env', 'envs', 'environment', 'environments', 'environment_variables', 'values', 'data', 'stringdata', 'secrets', 'config', 'configs', 'settings', 'services', 'context', 'contexts', 'jobs', 'steps', 'build', 'args', 'spec', 'template', 'containers', 'containerdefinitions', 'items', 'parameters', 'all', 'default', 'x'])
const place = (path: string[]): string => path.filter((p) => !PLAIN.has(p.toLowerCase())).join(' ')
/** Which kind of environment a word stands for. */
const standsFor = (s: string): EnvType | 'preview' | undefined =>
  /(^|[\W_])(prod|production|live)($|[\W_])/i.test(s) ? 'production' : /(^|[\W_])(stag|stage|staging|test|testing|qa)($|[\W_])/i.test(s) ? 'staging' : /(^|[\W_])(preview|branch)($|[\W_])/i.test(s) ? 'preview' : /(^|[\W_])(dev|develop|development|local)($|[\W_])/i.test(s) ? 'local' : undefined
/** The part that belongs to an environment, when there is no doubt. */
export function partFor(parts: Part[], env: { name: string; type: EnvType }): Part | undefined {
  const same = parts.find((p) => p.name.toLowerCase() === env.name.toLowerCase())
  const kind = parts.filter((p) => standsFor(p.name) === env.type)
  return same ?? (kind.length === 1 ? kind[0] : undefined)
}

function collect(read: (add: Add) => void): Pasted {
  const all = new Map<string, Map<string, string>>()
  const twice = new Set<string>()
  read((key, value, where = '') => {
    if (!NAME.test(key) || (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')) return
    const v = String(value)
    // Stands for a value that is kept somewhere else, and is none itself.
    if (/^\$\{\{[^}]*\}\}$/.test(v)) return
    const part = all.get(where) ?? new Map<string, string>()
    all.set(where, part)
    if ((part.get(key) ?? v) !== v) twice.add(key)
    part.set(key, v)
  })
  const list = (m: Map<string, string>) => [...m].map(([key, value]) => ({ key, value }))
  const more = twice.size ? { twice: [...twice] } : {}
  const merged = new Map<string, string>()
  let differ = new Set([...all.keys()].map(standsFor).filter((x) => x)).size > 1
  for (const part of all.values()) for (const [k, v] of part) (differ ||= (merged.get(k) ?? v) !== v), merged.set(k, v)
  if (!differ) return { pairs: list(merged), ...more }
  // What stands outside of all parts counts for each, unless the part has its own.
  const base = all.get('') ?? new Map<string, string>()
  const own = [...base].some(([k, v]) => [...all.values()].some((p) => (p.get(k) ?? v) !== v))
  return { pairs: [], parts: [...all].filter(([name]) => name || own).map(([name, part]) => ({ name: name || 'not in a section', pairs: list(new Map([...base, ...part])) })), ...more }
}
const count = (p: Pasted) => new Set([...p.pairs, ...(p.parts ?? []).flatMap((x) => x.pairs)].map((x) => x.key)).size
/** Secrets of Kubernetes are written in base64. */
function decoded(v: unknown): unknown {
  try {
    return typeof v === 'string' ? new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(v.trim()), (c) => c.charCodeAt(0))) : undefined
  } catch {
    return undefined
  }
}

/** Undefined when it is no JSON. */
function json(text: string): Pasted | undefined {
  const t = text.trim()
  let all: unknown
  try {
    const whole = /^["']/.test(t) ? `{${t.replace(/,$/, '')}}` : t
    JSON.parse(whole)
    // Numbers stay as they are written, because 1.10 and long ids would change.
    all = JSON.parse(whole.replace(/"(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*/g, (x) => (x[0] === '"' ? x : `"${x}"`)))
  } catch {
    return undefined
  }
  return collect((add) => {
    const words = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y) => typeof y === 'string') : typeof x === 'string' ? [x] : [])
    const walk = (x: unknown, path: string[], depth: number): void => {
      if (typeof x === 'string') {
        // As in the list that "docker inspect" prints.
        const m = /^([A-Z][A-Z0-9_]*)=([\s\S]*)$/.exec(x)
        return m ? add(m[1]!, m[2]!, place(path)) : undefined
      }
      if (!x || typeof x !== 'object' || depth > 8) return
      if (Array.isArray(x)) return x.forEach((y) => walk(y, path, depth + 1))
      const o = x as Record<string, unknown>
      const called = o.name ?? o.key ?? o.Name ?? o.Key ?? o.label
      if (typeof called === 'string') {
        // Amazon's parameters have a path for a name, such as /shop/production/API_KEY.
        const steps = called.startsWith('/') ? called.split('/').filter(Boolean) : [called]
        const name = steps.pop() ?? ''
        if (NAME.test(name)) {
          const at = [o.target, o.targets, o.environment, o.environments, o.context, o.stage].map(words).find((w) => w.length) ?? [place([...path, ...steps])]
          // Netlify has a list of values for each name.
          if (Array.isArray(o.values)) for (const v of o.values as Record<string, unknown>[]) add(name, v?.value, place(words(v?.context)))
          else for (const w of at) add(name, o.value ?? o.Value, PLAIN.has(w.toLowerCase()) ? '' : w)
          return
        }
        if (depth) path = [...path, ...steps, name]
      }
      for (const [k, v] of Object.entries(o)) {
        if (k === 'data' && o.kind === 'Secret' && v && typeof v === 'object') for (const [n, b] of Object.entries(v)) add(n, decoded(b), place(path))
        else if (k === 'SecretString' && typeof v === 'string' && v.startsWith('{')) {
          for (const p of json(v)?.pairs ?? []) add(p.key, p.value, place(path))
        } else if (v && typeof v === 'object') {
          // One that comes with more about it, as from Doppler.
          const inner = v as Record<string, unknown>
          if (NAME.test(k) && !Array.isArray(v)) add(k, inner.computed ?? inner.value ?? inner.raw, place(path))
          else walk(v, [...path, k], depth + 1)
        } else add(k, v, place(path))
      }
    }
    walk(all, [], 0)
  })
}

/** What follows "NAME:" in YAML, without quotes and remarks. */
function scalar(raw: string, remarks: boolean): string {
  const s = raw.trim()
  const double = /^"((?:[^"\\]|\\.)*)"/.exec(s)
  if (double) {
    try {
      return JSON.parse(`"${double[1]!}"`) as string
    } catch {
      return double[1]!
    }
  }
  const single = /^'((?:[^']|'')*)'/.exec(s)
  if (single) return single[1]!.replaceAll("''", "'")
  return remarks ? s.replace(/(^|\s)#.*$/, '').trimEnd() : s
}
/** YAML as in compose files and workflows, and the list that Heroku prints. */
function yaml(text: string): Pasted {
  const lines = text.split(/\r?\n/)
  const remarks = !/^=== /m.test(text)
  /** Each line with a name: where the name starts, and whether it begins an item of a list. */
  const named = lines.map((l) => {
    const m = /^(\s*)(-\s+)?["']?([\w./-]+)["']?\s*:(?:\s+(.*))?$/.exec(l)
    return m && { at: m[1]!.length + (m[2]?.length ?? 0), item: !!m[2], key: m[3]!, rest: m[4] ?? '' }
  })
  /** What is said about a block next to it, such as the kind of an object in Kubernetes. It can come after its data. */
  interface About { at: number; last: string; kind?: string; name?: string }
  const about: (About | undefined)[] = []
  let open: About[] = []
  lines.forEach((l, i) => {
    const m = named[i]
    const at = m?.at ?? l.search(/[^\s-]/)
    if (/^---/.test(l)) open = []
    else if (at >= 0) while (open.length && (open.at(-1)!.at > at || (m?.item && open.at(-1)!.at === at))) open.pop()
    if (!m) return
    if (open.at(-1)?.at !== at) open.push({ at, last: '' })
    const here = (about[i] = open.at(-1)!)
    const over = open.at(-2)
    here.last = m.key
    if (m.key === 'kind') here.kind ??= scalar(m.rest, true)
    if (m.key === 'name' && over?.last === 'metadata') over.name ??= scalar(m.rest, true)
  })
  const several = (text.match(/^\s*(?:-\s+)?kind:/gm)?.length ?? 0) > 1
  return collect((add) => {
    let name = ''
    let secret = -1
    let path: { at: number; key: string }[] = []
    const where = () => place(path.map((p) => p.key))
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!
      if (/^---/.test(l)) path = []
      const item = /^(\s*)-\s+(["']?)([A-Z][A-Z0-9_]*)=(.*)$/.exec(l)
      if (item) {
        path = path.filter((p) => p.at <= item[1]!.length)
        add(item[3]!, item[2] ? scalar(`${item[2]}${item[4]!}`, true) : scalar(item[4]!, true), where())
        continue
      }
      const m = named[i]
      if (!m) continue
      const { at, key, rest } = m
      path = path.filter((p) => p.at < (m.item ? at - 1 : at))
      if (at <= secret) secret = -1
      if (key === 'name') {
        name = scalar(rest, true)
        // The name of what the next lines are about, such as a container. Lines next to it are deeper than half a step.
        if (name && !NAME.test(name) && path.length) path.push({ at: at - 0.5, key: name })
      } else if (key === 'value' && name) (add(name, scalar(rest, true), where()), (name = ''))
      else if (NAME.test(key)) {
        let value = scalar(rest, remarks)
        const block = /^[|>]([+-]?)\d?\s*(#.*)?$/.exec(rest.trim())
        if (block) {
          const part: string[] = []
          while (i + 1 < lines.length && (!lines[i + 1]!.trim() || lines[i + 1]!.search(/\S/) > at)) part.push(lines[++i]!)
          const by = Math.min(...part.filter((x) => x.trim()).map((x) => x.search(/\S/)))
          value = part.map((x) => x.slice(by)).join(rest.trim().startsWith('>') ? ' ' : '\n').trimEnd()
        } else if (!rest.trim() && /^\s+\S/.test(lines[i + 1] ?? '') && lines[i + 1]!.search(/\S/) > at) {
          path.push({ at, key })
          continue
        }
        add(key, secret >= 0 ? decoded(value) : value, where())
      } else if (!scalar(rest, true)) {
        const data = key === 'data' || key === 'stringData'
        if (key === 'data' && about[i]?.kind === 'Secret') secret = at
        path.push({ at, key: (data && several && about[i]?.name) || key })
      }
    }
  })
}

/** Splits a line as a shell does. */
function words(line: string): string[] {
  const out: string[] = []
  const word = /(?:[^\s"'\\]|\\.|"(?:[^"\\]|\\.)*"|'[^']*')+/g
  for (const [w] of line.matchAll(word)) out.push(w.replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'|\\(.)/g, (_, d?: string, s?: string, c?: string) => d?.replace(/\\(["\\$`])/g, '$1') ?? s ?? c ?? ''))
  return out
}
/** PowerShell escapes with the backtick, so a backslash is only a backslash. */
function powershell(raw: string): string {
  const s = raw.trim()
  const double = /^"((?:[^"`]|`[\s\S]|"")*)"/.exec(s)
  if (double) return double[1]!.replace(/`([\s\S])|""/g, (_, c?: string) => (c === undefined ? '"' : (({ n: '\n', r: '\r', t: '\t' })[c] ?? c)))
  return /^'(?:[^']|'')*'/.test(s) ? scalar(s, true) : s.replace(/(\s#.*|;\s*)$/, '').trimEnd()
}
/** Commands that set variables: PowerShell, Windows, fish, Docker, and the tools of hosts such as "fly secrets set". */
function commands(text: string): Pasted {
  return collect((add) => {
    for (const l of text.replace(/[\\`]\r?\n\s*/g, ' ').split(/\r?\n/)) {
      if (!/[A-Z]/.test(l) || /^\s*(#|REM\b|::)/i.test(l)) continue
      const ps = /^\$env:(\w+)\s*=(.+)$/i.exec(l.trim())
      if (ps) {
        add(ps[1]!, powershell(ps[2]!))
        continue
      }
      if (/^\s*set\s+"?\w+=/i.test(l)) {
        // In Windows a & outside of quotes ends the command.
        for (const part of l.match(/(?:"[^"]*"|\^.|[^"&])+/g) ?? []) {
          const win = /^\s*set\s+(?:"(\w+)=(.*)"|(\w+)=(.*))\s*$/i.exec(part)
          if (win) add((win[1] ?? win[3])!, win[2] ?? win[4]!.replace(/\^(.)/g, '$1').trimEnd())
        }
        continue
      }
      const w = words(l)
      const two = /^(setx|ENV)$/i.test(w[0] ?? '') ? 1 : w[0] === 'set' && /^-\w*x/.test(w[1] ?? '') ? 2 : 0
      if (two && NAME.test(w[two] ?? '') && w[two + 1] !== undefined) {
        add(w[two]!, /^ENV$/i.test(w[0]!) ? w.slice(two + 1).join(' ') : w[two + 1]!)
        continue
      }
      // gh secret set NAME --body "value"
      const body = w.findIndex((x) => x === '--body' || x === '-b')
      const named = w.indexOf('set')
      if (body > 0 && named > 0 && w[body + 1] !== undefined) add(w[named + 1] ?? '', w[body + 1])
      for (const x of w) {
        const m = /^(?:-e|--[a-z][a-z-]*=)?([A-Z][A-Z0-9_]*)=([\s\S]*)$/.exec(x)
        if (m) add(m[1]!, m[2]!)
      }
    }
  })
}

/** A table: from a spreadsheet, as CSV, or as in a document. */
function table(text: string): Pasted {
  let rows: string[][] = []
  if (/^\s*\|.*\|/m.test(text)) rows = text.split(/\r?\n/).filter((l) => l.trim().startsWith('|')).map((l) => l.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|').replace(/^`(.*)`$/, '$1')))
  else {
    const by = text.includes('\t') ? '\t' : /^[^,\n]*;/.test(text) ? ';' : ','
    let row: string[] = []
    const cell = new RegExp(`(?:"((?:[^"]|"")*)"|([^${by}\\r\\n]*))(${by}|\\r?\\n|$)`, 'g')
    for (const m of text.matchAll(cell)) {
      row.push(m[1] !== undefined ? m[1].replaceAll('""', '"') : m[2]!.trim())
      if (m[3] !== by) (rows.push(row), (row = []))
    }
  }
  const head = rows[0]?.map((c) => c.toLowerCase().trim()) ?? []
  const of = (re: RegExp, or: number) => (head.some((c) => re.test(c)) ? head.findIndex((c) => re.test(c)) : or)
  const [k, v] = [of(/^(name|key|variable|variable name|env)$/, 0), of(/^(value|secret|password|secret value)$/, 1)]
  const e = of(/^(environment|environments|env|target|targets|scope|context|stage|app|service|project)$/, -1)
  // A column for each environment.
  const by = head.flatMap((c, i) => (i !== k && standsFor(c) ? [i] : []))
  if (by.length > 1) return collect((add) => rows.slice(1).forEach((r) => by.forEach((i) => r[i] && add((r[k] ?? '').trim(), r[i], rows[0]![i]!.trim()))))
  return collect((add) => rows.forEach((r) => r.length > 1 && add((r[k] ?? '').trim(), r[v], e === k || PLAIN.has((r[e] ?? '').toLowerCase()) ? '' : r[e]?.trim())))
}

/** What to call a key that came without a name. */
const CALLED: Record<string, string> = { 'AWS access key': 'AWS_ACCESS_KEY_ID', 'Slack token': 'SLACK_BOT_TOKEN', 'Slack webhook': 'SLACK_WEBHOOK_URL', 'Discord webhook': 'DISCORD_WEBHOOK_URL', 'Hugging Face token': 'HF_TOKEN', 'Replicate token': 'REPLICATE_API_TOKEN' }
const ADDRESS: [RegExp, string][] = [[/^mongodb/, 'MONGODB_URI'], [/^redis/, 'REDIS_URL'], [/^amqp/, 'AMQP_URL'], [/^/, 'DATABASE_URL']]
function lone(t: string): Pasted {
  const pem = /^-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[\sA-Za-z0-9+/=\\]+-----END [A-Z ]{0,30}PRIVATE KEY-----$/.test(t)
  if (/^\{[\s\S]*"type"\s*:\s*"service_account"/.test(t)) return { pairs: [{ key: 'GOOGLE_SERVICE_ACCOUNT_KEY', value: t }], kind: 'Google service account key' }
  if (!pem && /\s/.test(t)) return { pairs: [] }
  const kind = /^[sr]k_test_\w{20,}$/.test(t) ? 'Stripe secret key' : /^pk_(test|live)_\w{20,}$/.test(t) ? 'Stripe publishable key' : keysIn(t)[0]?.what
  if (!kind) return { pairs: [] }
  return { pairs: [{ key: kind === 'Address with a password' ? ADDRESS.find(([re]) => re.test(t))![1] : (CALLED[kind] ?? kind.toUpperCase().replaceAll(' ', '_')), value: t }], kind }
}

/** A settings file in TOML: the names before a heading belong to it. */
function toml(t: string, whole: EnvPair[]): Pasted {
  const heads = [...t.matchAll(/^[ \t]*\[\[?([\w."' -]+)\]\]?[ \t]*(?:#.*)?$/gm)]
  const parts = heads.map((h, i) => ({ name: place(h[1]!.replace(/["']/g, '').split('.').map((x) => x.trim())), pairs: parseDotenv(t.slice(h.index + h[0].length, heads[i + 1]?.index)) }))
  parts.unshift({ name: '', pairs: parseDotenv(t.slice(0, heads[0]!.index)) })
  const names = (list: EnvPair[]) => [...new Set(list.map((p) => p.key))].sort().join()
  // When a value holds a line like a heading, the parts do not add up to the whole.
  if (names(parts.flatMap((p) => p.pairs)) !== names(whole)) return { pairs: whole.filter((p) => NAME.test(p.key)) }
  return collect((add) => parts.forEach((x) => x.pairs.forEach((p) => add(p.key, p.value, x.name))))
}

export function readPasted(text: string): Pasted {
  const t = text.replace(/^\uFEFF/, '')
  const all = parseDotenv(t)
  const headings = /^\s*\[\[?[\w."' -]+\]\]?\s*(#.*)?$/m.test(t)
  const double = headings ? [] : repeated(t)
  const env: Pasted = headings ? toml(t, all) : { pairs: all, ...(double.length && { twice: double }) }
  // The first line that says something decides, because values may hold anything.
  const first = t.split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith('#'))?.trim() ?? ''
  if (count(env) && (t.length > 1e6 || /^(export\s+)?[\w.-]+\s*=/.test(first) || first.startsWith('['))) return env
  const fromJson = json(t)
  if (fromJson && count(fromJson)) return { ...fromJson, as: 'JSON' }
  let best = env
  for (const [as, read] of fromJson ? [] : ([['YAML', yaml], ['commands', commands], ['a table', table]] as const)) {
    const found = read(t)
    if (count(found) > count(best)) best = { ...found, as }
  }
  return count(best) ? best : lone(t.trim())
}
