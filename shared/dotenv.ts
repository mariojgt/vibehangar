export interface EnvPair {
  key: string
  value: string
  note?: string
}

/** Names such as 2FA_SECRET start with a digit, which a shell refuses and .env files allow. */
export const VARIABLE_NAME = /^(?:[A-Za-z_]|\d+[A-Z]*_)[A-Za-z0-9_.-]*$/

/**
 * Whether a comment or a note holds a value: a variable that is commented out, a long random word, or an address with a
 * password. Notes are readable by every AI token, so nothing like that may become one.
 */
export function holdsValue(text: string): boolean {
  // Longer than any note, and not worth a closer look.
  if (text.length > 2000) return true
  if (/^\s*(?:export\s+)?\w[\w.-]*\s*=\s*\S/.test(text)) return true
  // Further on in the text too, but not in the address of a page.
  if (/[\s:;,(][A-Za-z_][\w.-]*=\S/.test(text)) return true
  // A password in words: "password: hunter2", "the old token was abc".
  if (/\b(pass(word|wd|phrase|code)?|pwd|secret|token|key|pin)\b\s*([:=]|\s(is|was)\s)\s*\S+\s*$/i.test(text)) return true
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9_]*)\s*[=:]\s*\S/g)) if (m[1]!.includes('_')) return true
  if (/:\/\/[^\s/:@]*:[^\s/@]+@/.test(text)) return true
  return text.split(/[\s/?&=:,;'"`()<>[\]{}]+/).some((w) => w.length >= 20 && /\d/.test(w) && /[A-Za-z]/.test(w) && !/^[a-z]+(-[a-z0-9.]{1,12})+$/.test(w))
}

/**
 * Parses a .env file. Values are kept literally: $VARS are not expanded, so what goes in comes out.
 * A comment directly above a variable becomes its note, unless it holds a value itself.
 */
export function parseDotenv(text: string): EnvPair[] {
  const out = new Map<string, EnvPair>()
  for (const { key, value, note } of readLines(plainLines(text))) out.set(key, { key, value, ...(note && { note }) })
  return [...out.values()]
}

/** Every value that is written in the file, also one that a later line replaces. With `comments` also those that are commented out. */
export function writtenValues(text: string, comments = false): EnvPair[] {
  const src = plainLines(text)
  return [...readLines(src), ...(comments ? readLines(src.split('\n').flatMap((l) => /^[ \t]*#+[ \t]*((?:export[ \t]+)?\w[\w.-]*[ \t]*=.*)$/.exec(l)?.[1] ?? []).join('\n')) : [])].map(({ key, value }) => ({ key, value }))
}

/** Names that the file has more than once, with different values. The last one counts. */
export function repeated(text: string): string[] {
  const seen = new Map<string, string>()
  const out = new Set<string>()
  for (const { key, value } of readLines(plainLines(text))) {
    if ((seen.get(key) ?? value) !== value) out.add(key)
    seen.set(key, value)
  }
  return [...out]
}

const plainLines = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')

/** Every variable in the order of the file, with the place of its value. */
function readLines(src: string): (EnvPair & { from: number; to: number })[] {
  const out: (EnvPair & { from: number; to: number })[] = []
  const assign = /^[ \t]*(?:export[ \t]+)?((?:[A-Za-z_]|\d+[A-Z]*_)[A-Za-z0-9_.-]*)[ \t]*=[ \t]*/
  let pos = 0
  let comment: string[] = []
  while (pos < src.length) {
    const nl = src.indexOf('\n', pos)
    const eol = nl === -1 ? src.length : nl
    const line = src.slice(pos, eol)
    const m = assign.exec(line)
    if (!m) {
      const c = /^[ \t]*#+[ \t]?(.*)$/.exec(line)
      if (c && !/^[\s\-=#*_]*$/.test(c[1]!) && !holdsValue(c[1]!)) comment.push(c[1]!.trim())
      else if (!c) comment = []
      pos = eol + 1
      continue
    }
    let value: string
    let next = eol + 1
    const start = pos + m[0].length
    let to: number
    const quote = src[start]
    const close = quote === '"' || quote === "'" || quote === '`' ? closingQuote(src, start + 1, quote, eol) : -1
    if (close !== -1) {
      value = src.slice(start + 1, close)
      to = close + 1
      // In C:\new\temp nothing stands for a new line or a tab.
      if (quote === '"' && !/^[A-Za-z]:\\(?![\\"$`])[^\n]*$/.test(value)) value = value.replace(/\\([nrt"\\$`])/g, (_, c: string) => ({ n: '\n', r: '\r', t: '\t' })[c] ?? c)
      const after = src.indexOf('\n', close)
      next = after === -1 ? src.length : after + 1
    } else if (src.startsWith('-----BEGIN ', start) && PEM.test(src.slice(start, start + 20000))) {
      // A key that was pasted without quotes. Its last line would otherwise look like a variable of its own.
      value = PEM.exec(src.slice(start, start + 20000))![0]
      to = start + value.length
      const after = src.indexOf('\n', start + value.length)
      next = after === -1 ? src.length : after + 1
    } else {
      value = line.slice(m[0].length).replace(/(^|\s)#.*$/, '').trim()
      to = start + value.length
    }
    const note = comment.join(' ')
    out.push({ key: m[1]!, value, ...(note && note.length <= 300 ? { note } : {}), from: start, to })
    comment = []
    pos = next
  }
  return out
}

/**
 * Puts these values into the text of a .env file and leaves everything else as it is: comments, order, and variables
 * that only the file has. An empty value never replaces one that is there.
 */
export function updateDotenv(text: string, pairs: EnvPair[]): { text: string; changed: string[]; added: string[]; kept: string[] } {
  const src = plainLines(text)
  const lines = readLines(src)
  const want = new Map(pairs.filter((p) => VARIABLE_NAME.test(p.key)).map((p) => [p.key, p]))
  const names = new Set([...lines.map((l) => l.key), ...want.keys()])
  const changed = new Set<string>()
  let out = ''
  let at = 0
  for (const l of lines) {
    const p = want.get(l.key)
    if (!p || p.value === l.value || !p.value) continue
    // A file that names one twice gets the value in both places, because readers disagree about which one counts.
    out += src.slice(at, l.from) + quoteValue(p.value, names)
    at = l.to
    // What stands behind the closing quote belongs to the old value, unless it is a comment.
    const end = src.indexOf('\n', at)
    const rest = src.slice(at, end === -1 ? src.length : end)
    if (!/^[ \t]*(#.*)?$/.test(rest)) at += rest.length
    changed.add(l.key)
  }
  out += src.slice(at)
  const there = new Set(lines.map((l) => l.key))
  const added = [...want.values()].filter((p) => !there.has(p.key))
  if (added.length) out = `${out && !out.endsWith('\n') ? `${out}\n` : out}${formatDotenv(added, undefined, names)}`
  if (/\r\n/.test(text)) out = out.replace(/\n/g, '\r\n')
  return { text: (text.startsWith('\uFEFF') ? '\uFEFF' : '') + out, changed: [...changed], added: added.map((p) => p.key), kept: [...there].filter((k) => !want.has(k)) }
}

/** One key or certificate, or several in a row. An old one with a password has lines such as "Proc-Type: 4,ENCRYPTED" in it. */
const PEM = /^(?:-----BEGIN [A-Z0-9 ]{1,40}-----\n(?:(?!-----)[^])*-----END [A-Z0-9 ]{1,40}-----(?:\n(?=-----BEGIN ))?)+/

/** Before 0.7.67, a value with \" and # in it was cut off there, and before 0.7.77 a key with a password after its first line. Whether `saved` is what was left of this one. */
export const wasCut = (saved: string, value: string): boolean =>
  (saved.endsWith('\\') && value.startsWith(`${saved.slice(0, -1)}"`)) || (/^-----BEGIN [A-Z0-9 ]{1,40}-----$/.test(saved) && value.startsWith(`${saved}\n`))

/** Where a quoted value ends. Some never do: then the quote is part of the value, and the next lines are not. */
function closingQuote(s: string, from: number, q: string, eol: number): number {
  const rest = /[ \t]*(#.*)?(\n|$)/y
  // Only what may follow a value: nothing, or a comment.
  const ends = (i: number) => ((rest.lastIndex = i + 1), rest.test(s))
  const fresh = /^\s*($|#|(export[ \t]+)?[A-Za-z_][\w.-]{0,200}[ \t]{0,9}=)/.test(s.slice(eol + 1, eol + 300))
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\' && q === '"') {
      // "C:\app\" ends here when the next line starts something new. With another quote further on, as in "{\"color\": \"#fff\"}", this one is part of the value.
      if (fresh && s[i + 1] === q && i + 1 < eol && /^[ \t]*(#[^"]*)?$/.test(s.slice(i + 2, eol))) return i + 1
      i++
    } else if (s[i] === q) return i < eol || ends(i) ? i : -1
  }
  return -1
}

/**
 * Writes a value so that the usual .env readers and a shell that loads the file get the same thing back. Nothing in it
 * may run as a command there: $(...) and `...` do in double quotes, so they are escaped.
 * A new line after a letter and a colon stays one, because "a:\n" would be read as a folder on Windows.
 * With `names` a ${NAME} that points at another variable of the file stays a reference.
 */
export function quoteValue(v: string, names?: Set<string>): string {
  if (/^[A-Za-z0-9_./:@%+,=?-]*$/.test(v)) return v
  const refs = names && [...v.matchAll(/\$\{([A-Za-z_]\w*)\}/g)].some((m) => names.has(m[1]!))
  // A backslash at the end would make some readers look for the end of the value further down.
  if (!refs && !/['\r]|\\$/.test(v)) return `'${v}'`
  return `"${v.replace(/\$\{([A-Za-z_]\w*)\}|[\\"$`]/g, (x, name?: string) => (name && names?.has(name) ? x : `\\${x}`)).replace(/\n/g, /^[A-Za-z]:\n/.test(v) ? '\n' : '\\n').replace(/\r/g, '\\r')}"`
}

/** Names of variables with a value in this file that are not among these. */
export const onlyInFile = (text: string, keys: string[]): string[] => parseDotenv(text).filter((x) => x.value && !keys.includes(x.key)).map((x) => x.key)

export function formatDotenv(pairs: EnvPair[], header?: string, others: Iterable<string> = []): string {
  // Names and notes come from records that other tools can write, so none of them may start a line of its own.
  const oneLine = (s: string) => s.replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ')
  const lines = header ? [`# ${oneLine(header)}`, ''] : []
  const names = new Set([...pairs.map((p) => p.key), ...others])
  for (const p of pairs) {
    if (!VARIABLE_NAME.test(p.key)) continue
    if (p.note) lines.push(`# ${oneLine(p.note)}`)
    lines.push(`${p.key}=${quoteValue(p.value, names)}`)
  }
  return lines.join('\n') + '\n'
}
