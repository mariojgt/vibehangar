export interface EnvPair {
  key: string
  value: string
  note?: string
}

/**
 * Parses a .env file. Values are kept literally: $VARS are not expanded, so what goes in comes out.
 * A comment directly above a variable becomes its note.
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
      if (c && !/^[\s\-=#*_]*$/.test(c[1]!)) comment.push(c[1]!.trim())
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
