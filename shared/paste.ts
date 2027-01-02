import { parseDotenv, type EnvPair } from './dotenv.ts'
import { keysIn } from './leaks.ts'

/**
 * Names and values from wherever they were kept until now: a .env file, JSON, YAML, a list from a host, commands for a
 * terminal, or a table. In everything but a .env file only names in capitals count, because the rest of such a text has
 * names and values too that are no variables.
 */
export interface Pasted {
  pairs: EnvPair[]
  /** What it was read as, unless it is a .env file. */
  as?: string
  /** For a key without a name: what kind it is. The name in `pairs` is a suggestion. */
  kind?: string
}

const NAME = /^[A-Z][A-Z0-9_]{1,199}$/
type Add = (key: string, value: unknown) => void

/** Keeps the last value of each name, as a shell would. */
function collect(read: (add: Add) => void): EnvPair[] {
  const out = new Map<string, string>()
  read((key, value) => {
    if (!NAME.test(key) || (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')) return
    const v = String(value)
    // Stands for a value that is kept somewhere else, and is none itself.
    if (!/^\$\{\{[^}]*\}\}$/.test(v)) out.set(key, v)
  })
  return [...out].map(([key, value]) => ({ key, value }))
}
/** Secrets of Kubernetes are written in base64. */
function decoded(v: unknown): unknown {
  try {
    return typeof v === 'string' ? new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(v.trim()), (c) => c.charCodeAt(0))) : undefined
  } catch {
    return undefined
  }
}

/** Undefined when it is no JSON. */
function json(text: string): EnvPair[] | undefined {
  const t = text.trim()
  let all: unknown
  try {
    all = JSON.parse(/^["']/.test(t) ? `{${t.replace(/,$/, '')}}` : t)
  } catch {
    return undefined
  }
  return collect((add) => {
    const walk = (x: unknown, depth: number): void => {
      if (!x || typeof x !== 'object' || depth > 8) return
      if (Array.isArray(x)) return x.forEach((y) => walk(y, depth + 1))
      const o = x as Record<string, unknown>
      const name = o.name ?? o.key ?? o.Name ?? o.Key
      if (typeof name === 'string' && NAME.test(name)) return add(name, o.value ?? o.Value)
      for (const [k, v] of Object.entries(o)) {
        if (k === 'data' && o.kind === 'Secret' && v && typeof v === 'object') for (const [n, b] of Object.entries(v)) add(n, decoded(b))
        else if (v && typeof v === 'object') {
          // One that comes with more about it, as from Doppler.
          const inner = v as Record<string, unknown>
          if (NAME.test(k) && !Array.isArray(v)) add(k, inner.computed ?? inner.value ?? inner.raw)
          else walk(v, depth + 1)
        } else add(k, v)
      }
    }
    walk(all, 0)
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
function yaml(text: string): EnvPair[] {
  const lines = text.split(/\r?\n/)
  const remarks = !/^=== /m.test(text)
  const secret = /^kind:\s*Secret\s*$/m.test(text)
  return collect((add) => {
    let name = ''
    let inData = false
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!
      if (/^\S/.test(l)) inData = secret && /^data:\s*$/.test(l)
      const item = /^\s*-\s+(["']?)([A-Z][A-Z0-9_]*)=(.*)$/.exec(l)
      if (item) {
        add(item[2]!, item[1] ? scalar(`${item[1]}${item[3]!}`, true) : scalar(item[3]!, true))
        continue
      }
      const m = /^(\s*)(?:-\s+)?["']?(\w+)["']?\s*:(?:\s+(.*))?$/.exec(l)
      if (!m) continue
      const [, indent, key, rest = ''] = m
      if (key === 'name') name = scalar(rest, true)
      else if (key === 'value' && name) (add(name, scalar(rest, true)), (name = ''))
      else if (NAME.test(key!)) {
        let value = scalar(rest, remarks)
        const block = /^[|>]([+-]?)\d?\s*(#.*)?$/.exec(rest.trim())
        if (block) {
          const part: string[] = []
          while (i + 1 < lines.length && (!lines[i + 1]!.trim() || lines[i + 1]!.search(/\S/) > indent!.length)) part.push(lines[++i]!)
          const by = Math.min(...part.filter((x) => x.trim()).map((x) => x.search(/\S/)))
          value = part.map((x) => x.slice(by)).join(rest.trim().startsWith('>') ? ' ' : '\n').trimEnd()
        } else if (!rest.trim() && /^\s+\S/.test(lines[i + 1] ?? '') && lines[i + 1]!.search(/\S/) > indent!.length) continue
        add(key!, inData ? decoded(value) : value)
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
/** Commands that set variables: PowerShell, Windows, fish, Docker, and the tools of hosts such as "fly secrets set". */
function commands(text: string): EnvPair[] {
  return collect((add) => {
    for (const l of text.replace(/[\\`]\r?\n\s*/g, ' ').split(/\r?\n/)) {
      if (!/[A-Z]/.test(l) || /^\s*(#|REM\b|::)/i.test(l)) continue
      const ps = /^\$env:(\w+)\s*=(.+)$/i.exec(l.trim())
      if (ps) {
        add(ps[1]!, scalar(ps[2]!, true).replace(/;$/, ''))
        continue
      }
      const win = /^\s*set\s+(?:"(\w+)=(.*)"|(\w+)=(.*))\s*$/i.exec(l)
      if (win) {
        add((win[1] ?? win[3])!, win[2] ?? win[4]!)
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
function table(text: string): EnvPair[] {
  let rows: string[][] = []
  if (/^\s*\|.*\|/m.test(text)) rows = text.split(/\r?\n/).filter((l) => l.trim().startsWith('|')).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/^`(.*)`$/, '$1')))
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
  return collect((add) => rows.forEach((r) => r.length > 1 && add((r[k] ?? '').trim(), r[v])))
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

export function readPasted(text: string): Pasted {
  const t = text.replace(/^\uFEFF/, '')
  let env = parseDotenv(t)
  // A settings file in TOML has names of its own next to the variables.
  if (/^\s*\[\[?[\w."-]+\]\]?\s*$/m.test(t)) env = env.filter((p) => NAME.test(p.key))
  // The first line that says something decides, because values may hold anything.
  const first = t.split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith('#'))?.trim() ?? ''
  if (env.length && (t.length > 1e6 || /^(export\s+)?[\w.-]+\s*=/.test(first) || first.startsWith('['))) return { pairs: env }
  const fromJson = json(t)
  if (fromJson?.length) return { pairs: fromJson, as: 'JSON' }
  let best: Pasted = { pairs: env }
  for (const [as, read] of fromJson ? [] : ([['YAML', yaml], ['commands', commands], ['a table', table]] as const)) {
    const pairs = read(t)
    if (pairs.length > best.pairs.length) best = { pairs, as }
  }
  return best.pairs.length ? best : lone(t.trim())
}
