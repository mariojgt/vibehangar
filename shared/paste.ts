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
  /** Names that are in the text with a value that was not understood. Saving something else for it would be worse. */
  unread?: string[]
}
export interface Part {
  name: string
  pairs: EnvPair[]
}

const NAME = /^[A-Z][A-Z0-9_]{1,199}$/
/** Takes the place of a value that is there, but written in a way that is not understood. */
const UNREAD = Symbol('unread')
type Value = string | typeof UNREAD
/** `where` is the part of the text that the value belongs to, such as "production". A weak one only counts when that part has none of its own. */
type Add = (key: string, value: unknown, where?: string, weak?: boolean) => void

/** Words around variables that say nothing about which ones they are. */
const PLAIN = new Set(['vars', 'variables', 'env', 'envs', 'environment', 'environments', 'environment_variables', 'values', 'data', 'stringdata', 'secrets', 'config', 'configs', 'settings', 'services', 'context', 'contexts', 'jobs', 'steps', 'build', 'args', 'spec', 'template', 'containers', 'containerdefinitions', 'items', 'parameters', 'all', 'default', 'x'])
const place = (path: string[]): string => path.filter((p) => !PLAIN.has(p.toLowerCase())).join(' ')
/**
 * Which kind of environment a word stands for. Words such as "live" and "test" are also in names like "live-chat", so
 * those only count at the end.
 */
const standsFor = (s: string): EnvType | 'preview' | undefined =>
  /(^|[\W_])non[\W_]?prod/i.test(s) ? undefined
  : /(^|[\W_])(pre[\W_]?prod(uction)?|staging)($|[\W_])|(^|[\W_])(stag|stage|test|testing|qa)$/i.test(s) ? 'staging'
  : /(^|[\W_])(prod|production)($|[\W_])|(^|[\W_])live$/i.test(s) ? 'production'
  : /(^|[\W_])(preview|branch)$|^preview[\W_]/i.test(s) ? 'preview'
  : /(^|[\W_])development($|[\W_])|(^|[\W_])(dev|develop|local)$/i.test(s) ? 'local' : undefined
/** The part that belongs to an environment, when there is no doubt. */
export function partFor(parts: Part[], env: { name: string; type: EnvType }): Part | undefined {
  const same = parts.find((p) => p.name.toLowerCase() === env.name.toLowerCase())
  const kind = parts.filter((p) => standsFor(p.name) === env.type)
  return same ?? (kind.length === 1 ? kind[0] : undefined)
}

function collect(read: (add: Add) => void, names = NAME): Pasted {
  const all = new Map<string, Map<string, Value>>()
  const twice = new Set<string>()
  const unread = new Set<string>()
  const lent = new Map<string, Set<string>>()
  read((key, value, where = '', weak = false) => {
    if (!names.test(key) || (value !== UNREAD && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')) return
    const v: Value = value === UNREAD ? UNREAD : String(value)
    // Stands for a value that is kept somewhere else, and is none itself.
    if (v !== UNREAD && /^\$\{\{[^}]*\}\}$/.test(v)) return
    if (v === UNREAD) unread.add(key)
    const part = all.get(where) ?? new Map<string, Value>()
    all.set(where, part)
    const borrowed = lent.get(where) ?? new Set<string>()
    lent.set(where, borrowed)
    if (weak && part.has(key)) return
    if (!borrowed.has(key) && (part.get(key) ?? v) !== v) twice.add(key)
    if (weak) borrowed.add(key)
    else borrowed.delete(key)
    part.set(key, v)
  })
  const list = (m: Map<string, Value>) => [...m].flatMap(([key, value]) => (value === UNREAD ? [] : [{ key, value }]))
  const more = { ...(twice.size && { twice: [...twice] }), ...(unread.size && { unread: [...unread] }) }
  const merged = new Map<string, Value>()
  let differ = new Set([...all.keys()].map(standsFor).filter((x) => x)).size > 1
  for (const part of all.values()) for (const [k, v] of part) (differ ||= (merged.get(k) ?? v) !== v), merged.set(k, v)
  if (!differ) return { pairs: list(merged), ...more }
  // What stands outside of all parts counts for each, unless the part has its own.
  const base = all.get('') ?? new Map<string, Value>()
  const own = [...base].some(([k, v]) => [...all.values()].some((p) => (p.get(k) ?? v) !== v))
  return { pairs: [], parts: [...all].filter(([name]) => name || own).map(([name, part]) => ({ name: name || 'not in a section', pairs: list(new Map([...base, ...part])) })), ...more }
}
const count = (p: Pasted) => new Set([...[...p.pairs, ...(p.parts ?? []).flatMap((x) => x.pairs)].map((x) => x.key), ...(p.unread ?? [])]).size
/** Secrets of Kubernetes are written in base64. */
function decoded(v: unknown): unknown {
  try {
    return typeof v === 'string' ? new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(v.trim()), (c) => c.charCodeAt(0))) : undefined
  } catch {
    return undefined
  }
}

/** Without comments and commas too many, as in wrangler.jsonc and the settings of editors. */
const tidy = (t: string) =>
  t.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*(?:[^*]|\*(?!\/))*(?:\*\/|$)/g, (x) => (x[0] === '"' ? x : ' ')).replace(/"(?:[^"\\]|\\.)*"|,(?=\s{0,2000}[}\]])/g, (x) => (x === ',' ? '' : x)).trim()

/** Undefined when it is no JSON. */
function json(text: string): Pasted | undefined {
  let t = text.trim()
  const wrap = (t: string) => (/^"/.test(t) ? `{${t.replace(/,$/, '')}}` : t)
  let all: unknown
  try {
    try {
      JSON.parse(wrap(t))
    } catch (e) {
      if (!/^["{[/]/.test(t)) throw e
      t = tidy(t)
      JSON.parse(wrap(t))
    }
    const whole = wrap(t)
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
        // A container can be called WEB, and then it has no value but more inside.
        if (NAME.test(name) && !['value', 'Value', 'values'].every((x) => o[x] === undefined)) {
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

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', e: '\x1b', a: '\x07', 0: '\0', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' }
/** Text from double quotes, as in JSON, YAML and TOML. */
const unescaped = (s: string): string =>
  s.replace(/\\(?:x([\da-f]{2})|u([\da-f]{4})|U(00[01][\da-f]{5})|([\s\S]))/gi, (_, a?: string, b?: string, c?: string, one?: string) => (one !== undefined ? (ESCAPES[one] ?? one) : String.fromCodePoint(Math.min(parseInt((a ?? b ?? c)!, 16), 0x10ffff))))

/** What follows "NAME:" in YAML, without quotes and remarks. */
function scalar(raw: string, remarks: boolean): string {
  const s = raw.trim()
  const double = /^"((?:[^"\\]|\\.)*)"/.exec(s)
  if (double) return unescaped(double[1]!)
  const single = /^'((?:[^']|'')*)'/.exec(s)
  if (single) return single[1]!.replaceAll("''", "'")
  return remarks ? s.replace(/(^|\s)#.*$/, '').trimEnd() : s
}
/** A map or a list on one line, as in YAML and TOML: { A: x, B = "y" } or [A=x]. What is not understood keeps its name. */
function flow(s: string, add: (key: string, value: Value) => void): void {
  const quoted = `"(?:[^"\\\\]|\\\\.)*"|'(?:[^']|'')*'`
  const list = s[0] === '['
  const step = list ? new RegExp(`\\s*(?:(${quoted})\\s*|([^,\\]"']+))(,|\\]|$)`, 'y') : new RegExp(`\\s*["']?([\\w.-]+)["']?\\s*[:=]\\s*(?:(${quoted})\\s*|([^,{}[\\]"']*))(,|\\}|$)`, 'y')
  let read = (step.lastIndex = 1)
  for (let m = step.exec(s); m; m = step.exec(s)) {
    if (list) {
      const pair = /^([A-Z][A-Z0-9_]*)=([\s\S]*)$/.exec(m[1] ? scalar(m[1], false) : m[2]!.trim())
      if (pair) add(pair[1]!, pair[2]!)
    } else add(m[1]!, scalar(m[2] ?? m[3]!, false))
    if (m.at(-1) !== ',') return
    read = step.lastIndex
  }
  for (const [, name] of s.slice(read).matchAll(/([A-Z][A-Z0-9_]*)["']?\s*[:=]/g)) add(name!, UNREAD)
}

/** YAML as in compose files and workflows, and the list that Heroku prints. */
function yaml(text: string): Pasted {
  const lines = text.split(/\r?\n/)
  const remarks = !/^=== /m.test(text)
  const indent = (i: number) => lines[i]?.search(/\S/) ?? -1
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
  const several = (text.match(/^[ \t]*(?:-[ \t]+)?kind:/gm)?.length ?? 0) > 1
  return collect((add) => {
    let i = 0
    /** An item of a list says the name and the value of a variable on two lines, in any order. */
    let name = ''
    let early: Value | undefined
    let secret = -1
    let endless = false
    let path: { at: number; key: string; anchor?: string }[] = []
    /** What "&name" was put on, for "*name" further down. */
    const values = new Map<string, Value>()
    const maps = new Map<string, Map<string, Value>>()
    let borrowed = 0
    const where = () => place(path.map((p) => p.key))
    const put = (key: string, value: Value | undefined, weak = false) => {
      add(key, value, where(), weak)
      if (value !== undefined) for (const p of path) if (p.anchor) maps.get(p.anchor)?.set(key, value)
    }
    const borrow = (from: string, weak: boolean) => {
      for (const [k, v] of maps.get(from) ?? []) if (borrowed++ < 20000) put(k, v, weak)
    }
    /** The value that starts on line i, which may go on below. Leaves i at its last line. */
    const valueOf = (raw: string, at: number): Value => {
      let rest = raw.trim()
      if (!remarks) return scalar(rest, false)
      const anchor = /^&([\w.-]+)(?:\s+|$)/.exec(rest)
      if (anchor) rest = rest.slice(anchor[0].length)
      const v = read(rest, at)
      if (anchor) values.set(anchor[1]!, v)
      return v
    }
    const read = (raw: string, at: number): Value => {
      const rest = raw.replace(/^!!(?:str|int|float|bool)\s+/, '')
      const alias = /^\*([\w.-]+)\s*(?:#.*)?$/.exec(rest)
      if (alias) return values.get(alias[1]!) ?? UNREAD
      if (/^[|>][+-]?\d?[+-]?\s*(#.*)?$/.test(rest)) {
        const part: string[] = []
        while (i + 1 < lines.length && (!lines[i + 1]!.trim() || indent(i + 1) > at)) part.push(lines[++i]!)
        const by = part.reduce((n, x) => (x.trim() ? Math.min(n, x.search(/\S/)) : n), Infinity)
        return part.map((x) => x.slice(by)).join(rest.startsWith('>') ? ' ' : '\n').trimEnd()
      }
      // Another tag, or a name that starts like an alias: only the program that reads the file knows what it means.
      if (/^[!*]/.test(rest)) return UNREAD
      const quote = rest[0]
      if ((quote === '"' && !/^"(?:[^"\\]|\\.)*"/.test(rest)) || (quote === "'" && !/^'(?:[^']|'')*'(?!')/.test(rest))) {
        const end = quote === '"' ? /^(?:[^"\\]|\\.|\\$)*"/ : /^(?:[^']|'')*'(?!')/
        let to = i + 1
        while (!endless && to < lines.length && !end.test(lines[to]!)) to++
        if (endless || to >= lines.length) return (endless = true), UNREAD
        // A new line in the text is a space, and an empty line is a new line. After one backslash it is nothing.
        let whole = ''
        let between = ''
        for (const x of [rest, ...lines.slice(i + 1, to), end.exec(lines[to]!)![0]].map((x) => x.trim())) {
          if (!x) {
            whole += quote === '"' ? '\\n' : '\n'
            between = ''
            continue
          }
          const joins = quote === '"' && /(?:^|[^\\])(?:\\\\)*\\$/.test(x)
          whole += between + (joins ? x.slice(0, -1) : x)
          between = joins ? '' : ' '
        }
        i = to
        return scalar(whole, true)
      }
      let value = scalar(rest, true)
      if (value && quote !== '"' && quote !== "'") while (i + 1 < lines.length && indent(i + 1) > at && !named[i + 1] && !/^\s*(-\s|#)/.test(lines[i + 1]!)) value += ` ${lines[++i]!.trim().replace(/\s#.*$/, '').trimEnd()}`
      return value
    }
    for (; i < lines.length; i++) {
      const l = lines[i]!
      if (/^---/.test(l)) path = []
      // "- NAME=value", also when the text is written below.
      const item = /^(\s*)-\s+(["']?([A-Z][A-Z0-9_]*)=.*|[|>][+-]?\d?\s*(?:#.*)?)$/.exec(l)
      if (item) {
        path = path.filter((p) => p.at <= item[1]!.length)
        const v = valueOf(item[2]!, item[1]!.length)
        const pair = v === UNREAD ? null : /^([A-Z][A-Z0-9_]*)=([\s\S]*)$/.exec(v)
        if (pair) put(pair[1]!, pair[2]!)
        else if (item[3]) put(item[3], UNREAD)
        continue
      }
      const merge = /^(\s*)<<\s*:\s*\[?([*\w., -]+)\]?\s*(#.*)?$/.exec(l)
      if (merge) {
        path = path.filter((p) => p.at < merge[1]!.length)
        for (const x of merge[2]!.split(',')) borrow(x.trim().slice(1), true)
        continue
      }
      const m = named[i]
      if (!m) continue
      const { at, key, rest } = m
      path = path.filter((p) => p.at < (m.item ? at - 1 : at))
      if (at <= secret) secret = -1
      if (m.item) (name = ''), (early = undefined)
      const called = key === 'name' || key === 'key' ? scalar(rest, true) : ''
      if (called && (key === 'name' || NAME.test(called))) {
        name = called
        // The name of what the next lines are about, such as a container. Lines next to it are deeper than half a step.
        if (!NAME.test(called) && path.length) path.push({ at: at - 0.5, key: called })
        else if (early !== undefined) (put(name, early), (name = ''), (early = undefined))
      } else if (key === 'value') {
        const v = valueOf(rest, at)
        if (name) (put(name, v), (name = ''))
        else early = v
      } else if (NAME.test(key)) {
        if ((!rest.trim() || /^&[\w.-]+\s*(#.*)?$/.test(rest)) && indent(i + 1) > at) {
          path.push({ at, key })
          continue
        }
        const value = valueOf(rest, at)
        put(key, secret >= 0 && value !== UNREAD ? (decoded(value) as string | undefined) : value)
      } else {
        const anchor = /^&([\w.-]+)\s*(?:#.*)?$/.exec(rest)?.[1]
        const inside = rest.replace(/^&[\w.-]+\s+/, '')
        const data = key === 'data' || key === 'stringData'
        const here = { at, key: (data && several && about[i]?.name) || key, ...(anchor && { anchor }) }
        if (anchor) maps.set(anchor, new Map())
        if (anchor || !scalar(rest, true)) {
          if (key === 'data' && about[i]?.kind === 'Secret') secret = at
          path.push(here)
        } else if (/^[{[]/.test(inside) && /[A-Z]/.test(inside + (lines[i + 1] ?? ''))) {
          const all = [inside]
          while (!/[}\]]\s*(#.*)?$/.test(all.at(-1)!) && i + 1 < lines.length && indent(i + 1) >= at && !named[i + 1]?.item) all.push(lines[++i]!.trim())
          path.push(here)
          flow(all.join(' '), put)
          path.pop()
        } else if (/^\*[\w.-]+\s*(#.*)?$/.test(rest)) {
          path.push(here)
          borrow(rest.slice(1).split(/[\s#]/)[0]!, false)
          path.pop()
        }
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
/**
 * The commands in a text. A value in quotes may go on for several lines. A quote that never ends is left alone, unless a
 * value starts with it: then nobody can tell where that value ends.
 */
function statements(text: string, hold: (v: Value) => string): string[] {
  const t = text.replace(/\r\n?/g, '\n')
  const out: string[] = []
  /** Quotes that have no partner further on, so nobody needs to look for it again. */
  const alone: Record<string, boolean> = {}
  const lineEnd = (i: number) => (t.indexOf('\n', i) + 1 || t.length + 1) - 1
  for (let i = 0; i < t.length; ) {
    while (/\s/.test(t[i] ?? '')) i++
    const start = t.slice(i, i + 40)
    if (/^(#|REM\s|::)/i.test(start)) {
      i = lineEnd(i)
      continue
    }
    const windows = /^set\s+[^-\s]/i.test(start)
    const powershell = /^\$env:/i.test(start)
    let now = ''
    let from = i
    /** Where the last quote ended: 'it'"'"'s' is one value. */
    let closed = -1
    const upTo = (end: number, next: number) => ((now += t.slice(from, end)), (from = i = next))
    while (i < t.length) {
      const c = t[i]!
      if (c === '\n') break
      // The command goes on in the next line.
      if ((c === '\\' || c === '`' || (windows && c === '^')) && t[i + 1] === '\n') {
        upTo(i, i + 2)
        now += ' '
        continue
      }
      if (!windows) {
        if (c === ';' && /^;(\s|$|export\s|set\s|setx\s|\$env:)/i.test(t.slice(i, i + 8))) break
        if (c === '#' && /\s/.test(t[i - 1]!)) {
          upTo(i, lineEnd(i))
          break
        }
        if (c === '\\') {
          // 'it'\''s' is one value as well.
          if (closed === i) closed += 2
          i += 2
          continue
        }
      }
      if (c === '&' && t.startsWith(' && ', i - 1)) break
      if ((c !== '"' && c !== "'") || alone[c]) {
        i++
        continue
      }
      let end = i + 1
      const skip = c === '"' && !windows ? (powershell ? '`' : '\\') : ''
      while (end < t.length && t[end] !== c) end += t[end] === skip ? 2 : 1
      const starts = closed === i || /=\s*$|\s(--body|-b|--value)\s+$/.test(t.slice(Math.max(from, i - 12), i)) || /^.[A-Z][A-Z0-9_]*=/.test(t.slice(i, i + 200))
      if (end >= t.length) alone[c] = true
      if (end < t.length && ((starts && !windows) || end < lineEnd(i))) {
        closed = end + 1
        if (skip === '\\' && t.slice(i, end).includes('\\\n')) {
          const text = t.slice(i, closed).replace(/\\([\s\S])/g, (x, c: string) => (c === '\n' ? '' : x))
          upTo(i, closed)
          now += text
        } else i = closed
      }
      else if (starts && end >= t.length) {
        upTo(i, lineEnd(i))
        now += hold(UNREAD)
      } else i++
    }
    now += t.slice(from, i)
    if (now.trim()) out.push(now)
    i += t[i] === '&' ? 2 : 1
  }
  return out
}

/** Commands that set variables: PowerShell, Windows, fish, Docker, and the tools of hosts such as "fly secrets set". */
/** In a text with `export`, where a name may be written in any way. */
const ANY_NAME = /^([A-Za-z_]\w*)=([\s\S]*)$/
function commands(text: string, { hold, free }: Held, shell = false): Pasted {
  return collect((save) => {
    const add = (key: string, value: string | undefined, where = '') => save(key, free(value), where)
    const given = shell ? ANY_NAME : /^(?:-e|--[a-z][a-z-]*=)?([A-Z][A-Z0-9_]*)=([\s\S]*)$/
    for (const l of statements(text, hold)) {
      if (!shell && !/[A-Z]/.test(l)) continue
      const ps = /^\$env:(\w+)\s*=([\s\S]+)$/i.exec(l.trim())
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
      const option = (...names: string[]) => {
        for (const [i, x] of w.entries()) {
          const n = names.find((n) => x === n || x.startsWith(`${n}=`))
          if (n) return x === n ? w[i + 1] : x.slice(n.length + 1)
        }
        return undefined
      }
      // Which environment or app the command is for. In Docker, --env and -e have a name and a value.
      const said = option('--env', '--environment', '--context', '--stage', '--app', '--project', '-a', '-e')
      const where = said && /^[\w./-]+$/.test(said) && !NAME.test(said) ? place([said]) : ''
      // gh secret set NAME --body "value", netlify env:set NAME value, eas env:create --name NAME --value value
      const at = w.findIndex((x) => x === 'set' || x === 'env:set')
      const called = option('--name') ?? (at > 0 ? w[at + 1] : undefined)
      const value = option('--body', '-b', '--value') ?? (w[at] === 'env:set' && !w[at + 2]?.startsWith('--') ? w[at + 2] : undefined)
      if (called && NAME.test(called) && value !== undefined) {
        add(called, value, where)
        continue
      }
      for (const x of w) {
        const m = given.exec(x)
        if (m) add(m[1]!, m[2]!, where)
      }
    }
  }, shell ? /^[A-Za-z_]\w{0,199}$/ : NAME)
}

/** Columns that say something about a variable. */
const ABOUT = /desc|purpose|note|comment|requir|optional|type|default|example|sample|where|what|why|how|mean|used|usage|source|info|detail|format|owner|date|updated|created|link|^$|^-+$/
/** A table: from a spreadsheet, as CSV, or as in a document. */
function table(text: string): Pasted {
  let rows: string[][] = []
  // A value in a list with commas can have a line that looks like part of a table.
  if (/^[ \t]*\|.*\|/m.test(text) && !/^\s*["']?(name|key|variable|variable name)["']?\s*[,;\t]/i.test(text)) rows = text.split(/\r?\n/).filter((l) => l.trim().startsWith('|')).map((l) => l.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|').replace(/^`(.*)`$/, '$1')))
  else {
    // The first line decides, because a value can have a tab in it.
    const top = /^\s*([^\n]*)/.exec(text)![1]!
    const by = top.includes('\t') ? '\t' : /^[^,]*;/.test(top) ? ';' : ','
    let row: string[] = []
    const cell = new RegExp(`(?:"((?:[^"]|"")*)"|([^${by}\\r\\n]*))(${by}|\\r?\\n|$)`, 'g')
    for (const m of text.matchAll(cell)) {
      row.push(m[1] !== undefined ? m[1].replaceAll('""', '"') : m[2]!.trim())
      if (m[3] !== by) (rows.push(row), (row = []))
    }
  }
  const head = rows[0]?.map((c) => c.toLowerCase().trim()) ?? []
  const of = (re: RegExp, or: number) => (head.some((c) => re.test(c)) ? head.findIndex((c) => re.test(c)) : or)
  const k = of(/^(name|key|variable|variable name|env)$/, 0)
  const e = of(/^(environment|environments|env|target|targets|scope|context|stage|app|service|project)$/, -1)
  // A column for each environment.
  const by = head.flatMap((c, i) => (i !== k && standsFor(c) ? [i] : []))
  if (by.length > 1) return collect((add) => rows.slice(1).forEach((r) => by.forEach((i) => r[i] && add((r[k] ?? '').trim(), r[i], rows[0]![i]!.trim()))))
  // Without a heading, the second column has the values. With one, the column must say so, or be the only one that can: a
  // list of variables in a document often has what each is for, and no values.
  const v = of(/^(value|values|secret|password|secret value)$/, -1)
  const could = head.flatMap((c, i) => (i === k || i === e || ABOUT.test(c) ? [] : [i]))
  const at = NAME.test(rows[0]?.[k] ?? '') ? 1 : v >= 0 ? v : could.length === 1 ? could[0]! : -1
  if (at < 0) return { pairs: [] }
  return collect((add) => rows.forEach((r) => r.length > 1 && add((r[k] ?? '').trim(), r[at], e === k || PLAIN.has((r[e] ?? '').toLowerCase()) ? '' : r[e]?.trim())))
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

/** Values that other readers would cut at the end of a line or misread, put aside while they work. */
interface Held { hold: (v: Value) => string; free: (v: string | undefined) => Value | undefined }
function holder(): Held {
  const all: Value[] = []
  return { hold: (v) => `\u0001${all.push(v) - 1}\u0001`, free: (v) => (v === undefined ? v : (all[Number(/^\u0001(\d+)\u0001$/.exec(v)?.[1] ?? -1)] ?? v)) }
}
const HEADING = /^[ \t]*\[\[?[\w."' -]+\]\]?[ \t]*(#.*)?$/m
/** Text between """ and """ in TOML, or @" and "@ in PowerShell. */
function aside(all: string, { hold }: Held): string {
  const basic = (raw: string): Value => unescaped(raw.replace(/\\[ \t]*\n\s*/g, ''))
  // Only TOML has headings and escapes such as \u20ac.
  const text = HEADING.test(all) ? all.replace(/^([ \t]*[\w.-]+[ \t]*=[ \t]*)"((?:[^"\\\n]|\\.)*\\[uU](?:[^"\\\n]|\\.)*)"(?=[ \t]*(?:#.*)?\r?$)/gm, (_, name: string, raw: string) => name + hold(basic(raw))) : all
  let out = ''
  let from = 0
  for (const m of text.matchAll(/=[ \t]*("""|'''|@"\r?\n|@'\r?\n)/g)) {
    if (m.index < from) continue
    const start = m.index + m[0].length
    const toml = m[1]![0] !== '@'
    // In a shell, three quotes are an empty text and the start of another.
    if (toml && !/(^|\n)[ \t]*[\w.-]+[ \t]*$/.test((m.index < 200 ? '\n' : '') + text.slice(Math.max(0, m.index - 200), m.index))) continue
    const close = toml ? m[1]! : `\n${m[1]![1]}@`
    const end = text.indexOf(close, start)
    if (end < 0) break
    const raw = text.slice(start, end).replace(/\r\n/g, '\n')
    const value = !toml ? raw : m[1] === '"""' ? basic(raw.replace(/^\n/, '')) : raw.replace(/^\n/, '')
    out += `${text.slice(from, m.index)}=${hold(value)}`
    from = end + close.length
  }
  return out + text.slice(from)
}

/** A settings file in TOML: the names before a heading belong to it. */
function toml(t: string, whole: EnvPair[], { free }: Held): Pasted {
  const heads = [...t.matchAll(/^[ \t]*\[\[?([\w."' -]+)\]\]?[ \t]*(?:#.*)?$/gm)]
  const parts = heads.map((h, i) => ({ path: h[1]!.replace(/["']/g, '').split('.').map((x) => x.trim()), pairs: parseDotenv(t.slice(h.index + h[0].length, heads[i + 1]?.index)) }))
  parts.unshift({ path: [], pairs: parseDotenv(t.slice(0, heads[0]!.index)) })
  const names = (list: EnvPair[]) => [...new Set(list.map((p) => p.key))].sort().join()
  // When a value holds a line like a heading, the parts do not add up to the whole.
  if (names(parts.flatMap((p) => p.pairs)) !== names(whole)) return { pairs: whole.filter((p) => NAME.test(p.key)) }
  return collect((add) => {
    for (const { path, pairs } of parts) for (const p of pairs) {
      const steps = [...path, ...p.key.split('.')]
      const name = steps.pop()!
      // vars = { API_URL = "x" }
      if (p.value.startsWith('{') && !NAME.test(name)) flow(p.value, (k, v) => add(k, v, place([...steps, name])))
      else add(name, free(p.value), place(steps))
    }
  })
}

/** `export NAME="a"b`, where a shell puts the parts together. */
const PARTLY = /^[ \t]*export[ \t]+(\w+)=(?:"(?:[^"\\\n]|\\.)*"[^\s;#&|]|'[^'\n]*'[^\s;#&|]|[^\s"'`;#&|][^\s"'`;&|]*(?:"[^"\n]*"|'[^'\n]*'))/gm

export function readPasted(text: string): Pasted {
  const held = holder()
  const t = aside(text.replace(/^\uFEFF/, ''), held)
  const all = parseDotenv(t)
  const headings = HEADING.test(t)
  const double = headings ? [] : repeated(t)
  const values = all.map((p) => ({ ...p, value: held.free(p.value)! }))
  const unread = values.flatMap((p) => (p.value === UNREAD ? [p.key] : []))
  const env: Pasted = headings ? toml(t, all, held) : { pairs: values.filter((p): p is EnvPair => p.value !== UNREAD), ...(double.length && { twice: double }), ...(unread.length && { unread }) }
  // The first line that says something decides, because values may hold anything.
  const first = t.split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith('#'))?.trim() ?? ''
  // What only a shell reads right: two commands on one line, a quote inside of quotes, and quotes around a part of the value.
  const partly = new Set(t.length < 1e6 ? Array.from(t.matchAll(PARTLY), (m) => m[1]!) : [])
  const ends = /^[ \t]*export[ \t]+\w+=[^\s;"'`]+;[ \t]*$/m
  if (/^(export\s|[A-Za-z_]\w*=.*;[ \t]*export[ \t])/.test(first) && t.length < 1e6 && (partly.size || ends.test(t) || /;[ \t]*export[ \t]|[ \t][A-Z][A-Z0-9_]*=|'(\\'|"'")'/.test(t))) {
    const found = commands(t, held, true)
    const known = new Set([...[found.pairs, ...(found.parts ?? []).map((p) => p.pairs)].flat().map((p) => p.key), ...(found.unread ?? [])])
    const missed = [...new Set([...partly, ...Array.from(t.matchAll(/(?:^|;)[ \t]*export[ \t]+([A-Za-z_]\w*)=/gm), (m) => m[1]!)])].filter((k) => !known.has(k))
    const shell = partly.size || ends.test(t) || /;[ \t]*export[ \t]|'(\\'|"'")'/.test(t)
    // What it could not read has to be named, or nobody would notice.
    if (count(found) && (shell || count(found) > count(env))) return { ...found, ...((missed.length || found.unread) && { unread: [...(found.unread ?? []), ...missed] }), as: 'commands' }
  }
  // Names that only the other reader knows, such as `a`: better named than saved with half of the value.
  if (partly.size && !env.parts) {
    env.unread = [...new Set([...(env.unread ?? []), ...env.pairs.flatMap((p) => (partly.has(p.key) ? [p.key] : []))])]
    env.pairs = env.pairs.filter((p) => !partly.has(p.key))
    if (!env.pairs.length) return env
  }
  if (count(env) && (t.length > 1e6 || /^(export\s+)?[\w.-]+\s*=/.test(first) || (first.startsWith('[') && headings))) return env
  const fromJson = json(t)
  if (fromJson && count(fromJson)) return { ...fromJson, as: 'JSON' }
  // Something that starts like JSON and is none: other readers would find names in it, and get the values wrong.
  const broken = !fromJson && /^(\/[/*][\s\S]*)?\s*[{"]/.test(t.trimStart().slice(0, 2000)) && !/^"[^"\n]*"\s*[,;\t]/.test(t.trimStart())
  if (broken) {
    const found = t.trimStart().startsWith('{') ? collect((add) => flow(t.trim(), add)) : { pairs: [] }
    return count(found) && !/^\{[\s\S]*"type"\s*:\s*"service_account"/.test(t.trim()) ? { ...found, as: 'JSON' } : lone(t.trim())
  }
  // The lines of a certificate can look like variables too, so a beginning that is clear counts for more.
  const clear = /^(\$env:|(\$ |> )?(sudo )?(docker|podman|fly|flyctl|heroku|gh|railway|netlify|eas|supabase|dokku|set|setx|ENV|FROM)\s)/i.test(first) ? 'commands'
    : /^(\||["']?(name|key|variable|variable name)["']?\s*[,;\t])/i.test(first) ? 'a table' : /^(---|(- )?["']?[\w./-]+["']?:(\s|$))/.test(first) ? 'YAML' : ''
  const names = env.parts ? count(env) : env.pairs.filter((p) => NAME.test(p.key)).length
  let best = env
  for (const [as, read] of fromJson ? [] : ([['YAML', yaml], ['commands', (x: string) => commands(x, held)], ['a table', table]] as const)) {
    const found = read(t)
    if (as === clear && count(found) && (as !== 'YAML' || count(found) >= names)) return { ...found, as }
    if (count(found) > count(best)) best = { ...found, as }
  }
  return count(best) ? best : lone(t.trim())
}
