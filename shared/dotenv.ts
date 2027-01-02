export interface EnvPair {
  key: string
  value: string
  note?: string
}

/**
 * Whether a comment or a note holds a value: a variable that is commented out, a long random word, or an address with a
 * password. Notes are readable by every AI token, so nothing like that may become one.
 */
export function holdsValue(text: string): boolean {
  // Longer than any note, and not worth a closer look.
  if (text.length > 2000) return true
  if (/^\s*(?:export\s+)?[A-Za-z_][\w.-]*\s*=\s*\S/.test(text)) return true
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
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const assign = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*=[ \t]*/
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
    const quote = src[start]
    const close = quote === '"' || quote === "'" || quote === '`' ? closingQuote(src, start + 1, quote) : -1
    if (close !== -1) {
      value = src.slice(start + 1, close)
      if (quote === '"') value = value.replace(/\\([nrt"\\])/g, (_, c: string) => ({ n: '\n', r: '\r', t: '\t' })[c] ?? c)
      const after = src.indexOf('\n', close)
      next = after === -1 ? src.length : after + 1
    } else if (src.startsWith('-----BEGIN ', start) && PEM.test(src.slice(start, start + 20000))) {
      // A key that was pasted without quotes. Its last line would otherwise look like a variable of its own.
      value = PEM.exec(src.slice(start, start + 20000))![0]
      const after = src.indexOf('\n', start + value.length)
      next = after === -1 ? src.length : after + 1
    } else {
      value = line.slice(m[0].length).replace(/(^|\s)#.*$/, '').trim()
    }
    const note = comment.join(' ')
    out.set(m[1]!, { key: m[1]!, value, ...(note && note.length <= 300 ? { note } : {}) })
    comment = []
    pos = next
  }
  return [...out.values()]
}

const PEM = /^-----BEGIN [A-Z0-9 ]{1,40}-----\n[^-]*-----END [A-Z0-9 ]{1,40}-----/

function closingQuote(s: string, from: number, q: string): number {
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\' && q === '"') i++
    else if (s[i] === q) return i
  }
  return -1
}

/** Prefers the quoting every parser reads the same way: bare, then single quotes, then double. */
export function quoteValue(v: string): string {
  if (/^[A-Za-z0-9_./:@%+,=?&~-]*$/.test(v)) return v
  if (!v.includes("'") && !/[\r]/.test(v)) return `'${v}'`
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`
}

export function formatDotenv(pairs: EnvPair[], header?: string): string {
  // Names and notes come from records that other tools can write, so none of them may start a line of its own.
  const oneLine = (s: string) => s.replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ')
  const lines = header ? [`# ${oneLine(header)}`, ''] : []
  for (const p of pairs) {
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(p.key)) continue
    if (p.note) lines.push(`# ${oneLine(p.note)}`)
    lines.push(`${p.key}=${quoteValue(p.value)}`)
  }
  return lines.join('\n') + '\n'
}
